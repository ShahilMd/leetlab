import { randomUUID } from "node:crypto";
import { Server } from "@grpc/grpc-js";
import { signAccessToken } from "@leetlab/auth";
import { executionRequestedEventSchema, SUBJECTS } from "@leetlab/contracts";
import { createLogger } from "@leetlab/observability";
import { AckPolicy, connect } from "nats";
import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../../../apps/gateway/src/app";
import { createIdentityClient } from "../../../apps/gateway/src/identity-client";
import { createPracticeClient } from "../../../apps/gateway/src/practice-client";
import { registerCatalogExecution } from "../../catalog/src/execution-rpc";
import { createCodeBox } from "../../execution/src/adapters/judge0";
import { createExecutionClients } from "../../execution/src/clients";
import { createSubmissionJudge } from "../../execution/src/submission-judge";
import { startExecutionWorker } from "../../execution/src/worker";
import { PrismaClient } from "../node_modules/.prisma/practice-client/index.js";
import { startExecutionPublisher } from "./events";
import { registerExecutionJobs } from "./execution-rpc";
import { createExecutionRepository } from "./repository/execution";
import { createExecutionOutbox, createSubmissionRepository } from "./repository/prisma";
import { bindServer, createPracticeServer } from "./server";
import { PracticeService } from "./service";

const database = process.env.PRACTICE_INTEGRATION_DATABASE_URL;
const codeBoxUrl = process.env.CODEBOX_SMOKE_URL;
const jwt = {
  secret: "practice-integration-fixture-secret-with-length",
  issuer: "tests",
  audience: "tests",
};
const logger = createLogger({ service: "practice-test", level: "silent" });

describe.runIf(Boolean(database))("submission intake with Postgres and JetStream", () => {
  it(
    "queues, judges, retries and completes jobs while keeping private data server-side",
    async () => {
      const cleanup: (() => unknown | Promise<unknown>)[] = [];
      try {
        const db = new PrismaClient({ datasourceUrl: database });
        cleanup.push(() => db.$disconnect());
        const nats = await connect({ servers: process.env.NATS_URL ?? "nats://localhost:4222" });
        cleanup.push(() => nats.drain());
        const publisher = await startExecutionPublisher(nats, createExecutionOutbox(db), logger);
        cleanup.push(publisher);
        const manager = await nats.jetstreamManager();
        const lastSequence = (await manager.streams.info("EXECUTION_REQUESTS")).state.last_seq;
        const server = createPracticeServer(
          new PracticeService(createSubmissionRepository(db)),
          jwt,
        );
        const secret = "practice-worker-integration-secret-for-tests";
        const jobs = createExecutionRepository(db);
        registerExecutionJobs(server, jobs, secret);
        cleanup.push(() => server.forceShutdown());
        const port = await bindServer(server, "127.0.0.1:0");
        const url = `127.0.0.1:${port}`;
        const practice = createPracticeClient(url);
        const identity = createIdentityClient(url);
        cleanup.push(() => {
          practice.close();
          identity.close();
        });
        const patternId = randomUUID();
        const unused = async (): Promise<never> => {
          throw new Error("Unexpected pattern call");
        };
        const patternContent = {
          title: "Two pointers",
          category: "arrays",
          difficulty: "EASY",
          definition: "Use two indices.",
          complexity: "O(n)",
          cues: [{ text: "Check sorted input.", example: "Find a pair." }],
          antiSignals: ["Unsorted values"],
          pitfalls: ["Avoid using the same index twice."],
          lessons: [],
          referenceCode: [{ language: "python", code: "left = 0" }],
        };
        const app = buildApp({
          identity,
          practice,
          patterns: {
            detail: async (slug) => ({
              summary: {
                id: patternId,
                slug,
                title: patternContent.title,
                category: patternContent.category,
                difficulty: patternContent.difficulty,
                version: 1,
              },
              content: patternContent,
            }),
            list: unused,
            linked: unused,
            create: unused,
            preview: unused,
            update: unused,
            publish: unused,
          },
          config: {
            jwt,
            cookieSecure: false,
            accessTtlSeconds: 900,
            refreshTtlSeconds: 2_592_000,
            corsOrigin: "http://localhost:3000",
            rateLimitMax: 1000,
            trustProxy: false,
            ipHashSecret: jwt.secret,
          },
        });
        cleanup.push(() => app.close());
        const gateway = await app.listen({ host: "127.0.0.1", port: 0 });
        const actor = randomUUID();
        const { token } = await signAccessToken(
          { userId: actor, role: "USER", email: "first@example.com" },
          jwt,
        );
        const { token: other } = await signAccessToken(
          { userId: randomUUID(), role: "USER", email: "other@example.com" },
          jwt,
        );
        const csrf = (await app.inject("/api/v1/auth/csrf")).json().data.token as string;
        const problemId = randomUUID();
        const body = { problemId, language: "python", code: "print('private input')" };

        function post(path: string, payload: object, key = randomUUID()) {
          return fetch(`${gateway}/api/v1${path}`, {
            method: "POST",
            headers: {
              cookie: `ll_at=${token}; ll_csrf=${csrf}`,
              "x-csrf-token": csrf,
              "content-type": "application/json",
              "idempotency-key": key,
            },
            body: JSON.stringify(payload),
          });
        }

        expect((await post("/submissions", { ...body, expectedOutput: "forged" })).status).toBe(
          400,
        );
        const key = randomUUID();
        const [first, replay] = await Promise.all([
          post("/submissions", body, key),
          post("/submissions", body, key),
        ]);
        const raw = await first.text();
        expect(first.status, raw).toBe(202);
        const { id } = JSON.parse(raw).data as { id: string };
        expect(replay.status).toBe(202);
        expect(await replay.json()).toMatchObject({ data: { id, status: "QUEUED" } });
        expect((await post("/submissions", { ...body, code: "different" }, key)).status).toBe(409);
        expect(raw).not.toContain("private input");

        await vi.waitFor(async () => {
          const outbox = await db.executionOutbox.findUnique({ where: { submissionId: id } });
          expect(outbox?.deliveredAt).toBeTruthy();
        });
        const message = await manager.streams.getMessage("EXECUTION_REQUESTS", {
          seq: lastSequence + 1,
        });
        expect(message.subject).toBe(SUBJECTS.submissionRequested);
        expect(
          executionRequestedEventSchema.parse(JSON.parse(Buffer.from(message.data).toString())),
        ).toEqual({ submissionId: id });

        const detail = await fetch(`${gateway}/api/v1/submissions/${id}`, {
          headers: { cookie: `ll_at=${token}` },
        });
        expect(detail.status).toBe(200);
        expect(await detail.json()).toMatchObject({ data: { id, kind: "SUBMIT" } });
        const crossUser = await fetch(`${gateway}/api/v1/submissions/${id}`, {
          headers: { cookie: `ll_at=${other}` },
        });
        expect(crossUser.status).toBe(404);

        const [runOne, runTwo] = await Promise.all([
          post("/executions/run", { ...body, stdin: "" }),
          post("/executions/run", body),
        ]);
        expect(runOne.status).toBe(202);
        expect(runTwo.status).toBe(202);
        expect((await post("/executions/run", body)).status).toBe(429);
        const history = await fetch(`${gateway}/api/v1/problems/${problemId}/submissions?limit=2`, {
          headers: { cookie: `ll_at=${token}` },
        });
        expect(history.status).toBe(200);
        expect(await history.json()).toMatchObject({
          data: [{ kind: "RUN" }, { kind: "RUN" }],
          meta: { cursor: expect.any(String) },
        });
        const inputs = await db.submission.findMany({
          where: { userId: actor, kind: "RUN" },
          select: { stdin: true },
        });
        expect(inputs.map((row) => row.stdin)).toEqual(expect.arrayContaining(["", null]));
        expect(await db.submission.count({ where: { userId: actor } })).toBe(3);
        const liveProblemId = randomUUID();
        const liveCode = "print(int(input()) * 2)";
        const liveJudge = codeBoxUrl
          ? createCodeBox(codeBoxUrl, process.env.CODEBOX_AUTH_TOKEN ?? "")
          : undefined;
        const catalogRpc = new Server();
        cleanup.push(() => catalogRpc.forceShutdown());
        const expiredPatternId = randomUUID();
        const beforeView = await fetch(`${gateway}/api/v1/patterns/two-pointers/progress`, {
          headers: { cookie: `ll_at=${token}` },
        });
        expect(beforeView.status).toBe(200);
        expect(await beforeView.json()).toMatchObject({ data: { status: "NOT_STARTED" } });
        const view = await fetch(`${gateway}/api/v1/patterns/two-pointers/view`, {
          method: "POST",
          headers: { cookie: `ll_at=${token}; ll_csrf=${csrf}`, "x-csrf-token": csrf },
        });
        expect(view.status).toBe(200);
        expect(await view.json()).toMatchObject({ data: { status: "IN_PROGRESS" } });
        await db.patternLearning.create({
          data: {
            userId: actor,
            patternId: expiredPatternId,
            viewedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
          },
        });
        const visibilityCalls: string[] = [];
        registerCatalogExecution(
          catalogRpc,
          {
            async getTestcases(requestedId, visibility) {
              if (requestedId === liveProblemId && liveJudge) {
                expect(visibility).toBe("HIDDEN");
                return {
                  problemId: requestedId,
                  version: 1,
                  patternIds: [patternId],
                  testcases: Array.from({ length: 10 }, (_, ordinal) => ({
                    ordinal,
                    inputRef: `live:${ordinal}`,
                    expectedRef: `live:${ordinal * 2}`,
                    inputHash: "",
                    expectedHash: "",
                    weight: 1,
                  })),
                };
              }
              expect(requestedId).toBe(problemId);
              visibilityCalls.push(visibility);
              return {
                problemId,
                version: 1,
                patternIds: visibility === "HIDDEN" ? [patternId, expiredPatternId] : [],
                testcases: [
                  {
                    ordinal: 0,
                    inputRef: `${visibility}:input`,
                    expectedRef: `${visibility}:expected`,
                    inputHash: "",
                    expectedHash: "",
                    weight: 1,
                  },
                ],
              };
            },
          },
          secret,
        );
        const catalogPort = await bindServer(catalogRpc, "127.0.0.1:0");
        const clients = createExecutionClients(url, `127.0.0.1:${catalogPort}`, secret);
        cleanup.push(() => clients.close());
        // Claim on a separate connection and disconnect without acknowledging the job.
        await manager.consumers.add("EXECUTION_REQUESTS", {
          durable_name: "execution-worker-v1",
          filter_subject: SUBJECTS.submissionRequested,
          ack_policy: AckPolicy.Explicit,
          ack_wait: 2_000_000_000,
          max_ack_pending: 4,
        });
        const lostWorker = await connect({
          servers: process.env.NATS_URL ?? "nats://localhost:4222",
        });
        try {
          const consumer = await lostWorker
            .jetstream()
            .consumers.get("EXECUTION_REQUESTS", "execution-worker-v1");
          const unacked = await consumer.next({ expires: 3000 });
          expect(unacked?.json()).toEqual({ submissionId: id });
          await expect(clients.claim(id, 1)).resolves.toMatchObject({
            terminal: false,
            delivery: 1,
          });
        } finally {
          await lostWorker.close();
        }

        const artifactReads: string[] = [];
        let failedAttempts = 0;
        const stopWorker = await startExecutionWorker(
          nats,
          clients,
          createSubmissionJudge(
            clients,
            {
              async read(ref) {
                if (ref.startsWith("live:")) return ref.slice(5);
                artifactReads.push(ref);
                return ref;
              },
            },
            {
              async runBatch(cases, signal) {
                if (liveJudge && cases[0]?.code === liveCode)
                  return liveJudge.runBatch(cases, signal);
                return cases.map((test) => {
                  if (test.code === "force failure") {
                    failedAttempts++;
                    throw new Error("Judge fixture unavailable");
                  }
                  if (test.expectedOutput === undefined) {
                    return { verdict: "COMPLETED", stdout: `stdin=${test.stdin}` };
                  }
                  return { verdict: "ACCEPTED", stdout: "private judge output" };
                });
              },
            },
          ),
          logger,
        );
        cleanup.push(stopWorker);

        await vi.waitFor(
          async () => {
            const records = await db.submission.findMany({ where: { userId: actor } });
            expect(records).toHaveLength(3);
            expect(records.every((row) => row.status === "DONE")).toBe(true);
          },
          { timeout: 10_000 },
        );
        const recovered = await db.submission.findUnique({ where: { id } });
        expect(recovered?.delivery).toBeGreaterThan(1);
        const completed = await fetch(`${gateway}/api/v1/submissions/${id}`, {
          headers: { cookie: `ll_at=${token}` },
        });
        const publicResult = await completed.text();
        expect(publicResult).not.toContain("private judge output");
        expect(JSON.parse(publicResult)).toMatchObject({
          data: {
            status: "DONE",
            verdict: "ACCEPTED",
            results: [{ ordinal: 0, verdict: "ACCEPTED" }],
          },
        });
        expect(visibilityCalls.sort()).toEqual(["HIDDEN", "PUBLIC", "PUBLIC"]);
        expect(artifactReads.sort()).toEqual([
          "HIDDEN:expected",
          "HIDDEN:input",
          "PUBLIC:expected",
          "PUBLIC:input",
        ]);
        expect(await db.solvedProblem.count({ where: { userId: actor } })).toBe(1);
        const progress = await fetch(`${gateway}/api/v1/me/progress`, {
          headers: { cookie: `ll_at=${token}` },
        });
        expect(progress.status).toBe(200);
        expect(await progress.json()).toMatchObject({
          data: { solvedCount: 1, patternLoopsCompleted: 1 },
        });
        await clients.complete({
          id,
          delivery: 1,
          verdict: "ACCEPTED",
          results: [],
          patternIds: [patternId],
        });
        await expect(practice.getPatternLearning(patternId, token)).resolves.toMatchObject({
          status: "MASTERED",
          completedAt: expect.any(String),
        });
        await expect(practice.getPatternLearning(expiredPatternId, token)).resolves.toMatchObject({
          status: "IN_PROGRESS",
        });
        await expect(practice.getPatternLearning(patternId, other)).resolves.toMatchObject({
          status: "NOT_STARTED",
        });
        expect(
          await db.patternLearning.count({ where: { userId: actor, completedAt: { not: null } } }),
        ).toBe(1);
        expect(await db.solvedProblem.count({ where: { userId: actor } })).toBe(1);

        const failure = await post("/submissions", { ...body, code: "force failure" });
        expect(failure.status).toBe(202);
        const failedId = ((await failure.json()) as { data: { id: string } }).data.id;
        await vi.waitFor(
          async () => {
            const row = await db.submission.findUnique({ where: { id: failedId } });
            expect(row?.status).toBe("FAILED");
            expect(row?.verdict).toBe("JUDGE_ERROR");
          },
          { timeout: 10_000 },
        );
        expect(failedAttempts).toBe(3);
        const dead = await manager.streams.getMessage("EXECUTION_DEAD_LETTERS", {
          last_by_subj: SUBJECTS.submissionDeadLetter,
        });
        expect(JSON.parse(Buffer.from(dead.data).toString())).toMatchObject({
          submissionId: failedId,
          attempts: 3,
        });
        if (liveJudge) {
          const started = performance.now();
          const live = await post("/submissions", {
            ...body,
            problemId: liveProblemId,
            code: liveCode,
          });
          expect(live.status).toBe(202);
          const queuedMs = Math.round(performance.now() - started);
          const liveId = ((await live.json()) as { data: { id: string } }).data.id;
          await vi.waitFor(
            async () => {
              const row = await db.submission.findUnique({ where: { id: liveId } });
              expect(row?.verdict).toBe("ACCEPTED");
            },
            { timeout: 25_000, interval: 75 },
          );
          console.info(
            `Live CodeBox submission enqueue ${queuedMs} ms; API-to-verdict ${Math.round(performance.now() - started)} ms`,
          );
          const response = await fetch(`${gateway}/api/v1/submissions/${liveId}`, {
            headers: { cookie: `ll_at=${token}` },
          });
          expect(response.status).toBe(200);
          const result = (await response.json()) as {
            data: { results: unknown[]; verdict: string };
          };
          expect(result.data.verdict).toBe("ACCEPTED");
          expect(result.data.results).toHaveLength(10);
          expect(JSON.stringify(result)).not.toMatch(/stdout|expectedOutput|inputRef/);
          expect(await db.solvedProblem.count({ where: { userId: actor } })).toBe(2);
        }
      } finally {
        for (const close of cleanup.reverse()) await close();
      }
    },
    codeBoxUrl ? 60_000 : 30_000,
  );
});
