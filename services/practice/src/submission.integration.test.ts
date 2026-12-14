import { randomUUID } from "node:crypto";
import { signAccessToken } from "@leetlab/auth";
import { executionRequestedEventSchema, SUBJECTS } from "@leetlab/contracts";
import { createLogger } from "@leetlab/observability";
import { connect } from "nats";
import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../../../apps/gateway/src/app";
import { createIdentityClient } from "../../../apps/gateway/src/identity-client";
import { createPracticeClient } from "../../../apps/gateway/src/practice-client";
import { PrismaClient } from "../node_modules/.prisma/practice-client/index.js";
import { startExecutionPublisher } from "./events";
import { createExecutionOutbox, createSubmissionRepository } from "./repository/prisma";
import { bindServer, createPracticeServer } from "./server";
import { PracticeService } from "./service";

const database = process.env.PRACTICE_INTEGRATION_DATABASE_URL;
const jwt = {
  secret: "practice-integration-fixture-secret-with-length",
  issuer: "tests",
  audience: "tests",
};
const logger = createLogger({ service: "practice-test", level: "silent" });

describe.runIf(Boolean(database))("submission intake with Postgres and JetStream", () => {
  it("queues jobs exactly once, enforces quotas and ownership, and keeps job data private", async () => {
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
      const server = createPracticeServer(new PracticeService(createSubmissionRepository(db)), jwt);
      cleanup.push(() => server.forceShutdown());
      const port = await bindServer(server, "127.0.0.1:0");
      const url = `127.0.0.1:${port}`;
      const practice = createPracticeClient(url);
      const identity = createIdentityClient(url);
      cleanup.push(() => {
        practice.close();
        identity.close();
      });
      const app = buildApp({
        identity,
        practice,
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

      expect((await post("/submissions", { ...body, expectedOutput: "forged" })).status).toBe(400);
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
    } finally {
      for (const close of cleanup.reverse()) await close();
    }
  }, 15_000);
});
