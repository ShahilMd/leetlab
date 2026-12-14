import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, get } from "node:http";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Metadata, Server, ServerCredentials, status } from "@grpc/grpc-js";
import { signAccessToken } from "@leetlab/auth";
import { loadDotenv } from "@leetlab/config";
import {
  problemIdSchema,
  problemSummarySchema,
  type ReferenceValidationServiceServer,
  ReferenceValidationServiceService,
  type ValidateReferenceSolutionsRequest,
} from "@leetlab/contracts";
import { createLogger } from "@leetlab/observability";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { Redis } from "ioredis";
import { connect } from "nats";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildApp } from "../../../apps/gateway/src/app";
import { createCatalogAdminClient } from "../../../apps/gateway/src/catalog-admin-client";
import { createCatalogClient } from "../../../apps/gateway/src/catalog-client";
import { createIdentityClient } from "../../../apps/gateway/src/identity-client";
import { createPatternClient } from "../../../apps/gateway/src/pattern-client";
import { PrismaClient } from "../node_modules/.prisma/catalog-client/index.js";
import { createBlobStore } from "./blob-store";
import { createCatalogCache, createCatalogReadCache, invalidateCatalogCache } from "./cache";
import { startCatalogEvents } from "./catalog-events";
import { registerPatternRpc } from "./pattern-rpc";
import { createReferenceValidator } from "./reference-validator";
import { createAuthoringRepository } from "./repository/authoring";
import { createCatalogOutbox } from "./repository/outbox";
import { createPatternRepository } from "./repository/patterns";
import { createCatalogRepository, readCatalogVersion } from "./repository/prisma";
import { createCatalogServer } from "./server";
import { CatalogService, createCatalogAuthoring } from "./service";

loadDotenv();

const database = process.env.CATALOG_INTEGRATION_DATABASE_URL;
if (!database)
  throw new Error("Set CATALOG_INTEGRATION_DATABASE_URL to an isolated, migrated database");
const jwt = {
  secret: "catalog-integration-secret-at-least-32-characters",
  issuer: "test",
  audience: "test",
};
const logger = createLogger({ service: "catalog-integration", level: "silent" });

function bind(server: Server): Promise<string> {
  return new Promise((resolve, reject) =>
    server.bindAsync("127.0.0.1:0", ServerCredentials.createInsecure(), (error, port) =>
      error ? reject(error) : resolve(`127.0.0.1:${port}`),
    ),
  );
}

describe("catalog authoring over HTTP and gRPC", () => {
  it("publishes validated immutable revisions, keeps private blobs private, and invalidates cached reads", async () => {
    const cleanup: (() => unknown | Promise<unknown>)[] = [];

    try {
      const receivedTraces: Buffer[] = [];
      const collector = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
          receivedTraces.push(Buffer.concat(chunks));
          response.end("{}");
        });
      });
      collector.listen(0, "127.0.0.1");
      await once(collector, "listening");
      cleanup.push(() => collector.close());
      const collectorAddress = collector.address();
      if (!collectorAddress || typeof collectorAddress === "string") {
        throw new Error("Missing test collector address");
      }
      const telemetry = new NodeSDK({
        serviceName: "catalog-test",
        traceExporter: new OTLPTraceExporter({
          url: `http://127.0.0.1:${collectorAddress.port}/v1/traces`,
        }),
      });
      telemetry.start();
      cleanup.push(() => telemetry.shutdown());

      const db = new PrismaClient({ datasourceUrl: database });
      cleanup.push(() => db.$disconnect());

      const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
      cleanup.push(() => redis.quit());
      const nats = await connect({ servers: process.env.NATS_URL ?? "nats://localhost:4222" });
      cleanup.push(() => nats.drain());
      const closeEvents = await startCatalogEvents(
        createCatalogOutbox(db),
        nats,
        () => invalidateCatalogCache(redis),
        logger,
      );
      cleanup.push(closeEvents);
      const storage = new S3Client({
        endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9000",
        region: process.env.S3_REGION ?? "us-east-1",
        forcePathStyle: true,
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY ?? "leetlab",
          secretAccessKey: process.env.S3_SECRET_KEY ?? "leetlab_dev_secret",
        },
      });
      cleanup.push(() => storage.destroy());
      const bucket = process.env.S3_BUCKET ?? "leetlab";

      let allowValidation = false;
      let blockValidation: Promise<void> | undefined;
      const validationRequests: ValidateReferenceSolutionsRequest[] = [];
      const validationServer = new Server();
      cleanup.push(() => validationServer.forceShutdown());
      const validationHandlers: ReferenceValidationServiceServer = {
        async validateReferenceSolutions({ request }, done) {
          validationRequests.push(request);
          await blockValidation;
          done(null, { passed: allowValidation });
        },
      };
      validationServer.addService(ReferenceValidationServiceService, validationHandlers);
      const validator = createReferenceValidator(await bind(validationServer));
      cleanup.push(() => validator.close());

      const authoring = createCatalogAuthoring(
        createAuthoringRepository(db),
        createBlobStore(storage, bucket),
        validator,
      );
      const repository = createCatalogCache(redis, createCatalogRepository(db), () =>
        readCatalogVersion(db),
      );
      let ready = true;
      const catalogServer = createCatalogServer({
        service: new CatalogService(repository, authoring),
        logger,
        jwt: jwt,
        checkReady: () => {
          if (!ready) return Promise.reject(new Error("test database outage"));
          return readCatalogVersion(db);
        },
      });
      cleanup.push(() => catalogServer.forceShutdown());
      registerPatternRpc(
        catalogServer,
        createPatternRepository(db),
        createCatalogReadCache(redis, () => readCatalogVersion(db)),
        jwt,
        logger,
      );
      const address = await bind(catalogServer);
      const patterns = createPatternClient(address);
      cleanup.push(() => patterns.close());
      const catalogAdmin = createCatalogAdminClient(address);
      const catalog = createCatalogClient(address);
      const identity = createIdentityClient(address);
      cleanup.push(() => {
        catalogAdmin.close();
        catalog.close();
        identity.close();
      });
      const app = buildApp({
        identity: {
          ...identity,
          ping: async (message) => ({
            message,
            service: "identity",
            timestamp: new Date().toISOString(),
          }),
        },
        catalog,
        catalogAdmin,
        patterns,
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
      const gatewayUrl = await app.listen({ host: "127.0.0.1", port: 0 });
      const readiness = await fetch(`${gatewayUrl}/health/ready`);
      expect(readiness.status).toBe(200);
      expect(await readiness.json()).toMatchObject({ dependencies: { catalog: "catalog" } });
      ready = false;
      expect((await fetch(`${gatewayUrl}/health/ready`)).status).toBe(503);
      expect((await fetch(`${gatewayUrl}/health/live`)).status).toBe(200);
      ready = true;

      const actor = randomUUID();
      const { token: adminToken } = await signAccessToken(
        { userId: actor, role: "ADMIN", email: "admin@example.com" },
        jwt,
      );
      const { token: userToken } = await signAccessToken(
        { userId: randomUUID(), role: "USER", email: "user@example.com" },
        jwt,
      );
      const csrf = (await app.inject("/api/v1/auth/csrf")).json().data.token as string;
      const base = "/api/v1/admin/problems";
      const key = randomUUID();
      const content = {
        title: "Pair Sum",
        slug: key,
        source: "ORIGINAL",
        sourceProblemId: key,
        sourceUrl: "",
        difficulty: "EASY",
        statement: "Find a pair.",
        tags: [key],
        patternSlugs: ["two-pointers"],
        constraints: [],
        examples: [],
        templates: [],
      };
      const mutate = async (
        method: "POST" | "PUT" | "DELETE",
        url: string,
        payload: object,
        token = adminToken,
      ) => {
        const response = await fetch(`${gatewayUrl}${url}`, {
          method,
          body: JSON.stringify(payload),
          headers: {
            "content-type": "application/json",
            "x-csrf-token": csrf,
            cookie: `ll_at=${token}; ll_csrf=${csrf}`,
          },
        });
        const body = await response.text();
        return { statusCode: response.status, body, json: () => JSON.parse(body) };
      };

      expect((await mutate("POST", base, content, userToken)).statusCode).toBe(403);
      expect(
        (
          await app.inject({
            method: "POST",
            url: base,
            payload: content,
            cookies: { ll_at: adminToken },
          })
        ).statusCode,
      ).toBe(403);
      await expect(
        catalogAdmin.create({ ...content, source: "ORIGINAL", difficulty: "EASY" }, userToken),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        cause: expect.objectContaining({
          code: status.PERMISSION_DENIED,
          metadata: expect.any(Metadata),
        }),
      });
      const created = await mutate("POST", base, content);
      expect(created.statusCode, created.body).toBe(201);
      const { id } = created.json().data as { id: string };
      const draftRead = await fetch(`${gatewayUrl}${base}/${id}`, {
        headers: { cookie: `ll_at=${adminToken}` },
      });
      expect(draftRead.status).toBe(200);
      expect(await draftRead.json()).toMatchObject({
        data: { id, revision: 1, publishedVersion: 0, testcaseCount: 0, solutionLanguages: [] },
      });
      const detail = `/api/v1/problems/${id}`;
      const list = `/api/v1/problems?tag=${key}&pattern=two-pointers&source=ORIGINAL&difficulty=EASY&q=pair`;
      expect((await app.inject(detail)).statusCode).toBe(404);
      expect((await app.inject(list)).json().data).toEqual([]);

      const testcases = [
        {
          visibility: "HIDDEN",
          input: "PRIVATE INPUT",
          expectedOutput: "PRIVATE OUTPUT",
          weight: 1,
        },
      ];
      const cases = await mutate("POST", `${base}/${id}/testcases`, {
        expectedRevision: 1,
        testcases,
      });
      expect(cases.statusCode, cases.body).toBe(200);
      expect(cases.body).not.toContain("PRIVATE");
      expect(
        (await mutate("PUT", `${base}/${id}`, { expectedRevision: 1, content })).statusCode,
      ).toBe(409);

      const solutions = [{ language: "python", code: "PRIVATE SOLUTION" }];
      const stored = await mutate("PUT", `${base}/${id}/reference-solutions`, {
        expectedRevision: 2,
        solutions,
      });
      expect(stored.statusCode, stored.body).toBe(200);
      const publish = (expectedRevision: number) =>
        mutate("POST", `${base}/${id}/publish`, { expectedRevision });
      expect((await publish(3)).statusCode).toBe(400);
      expect((await app.inject(detail)).statusCode).toBe(404);

      const [validation] = validationRequests;
      expect(validation).toMatchObject({ problemId: id, draftRevision: 3 });
      if (!validation) throw new Error("Missing validation request");
      const expected = validation.testcases[0]?.expectedRef;
      const solution = validation.solutions[0]?.codeRef;
      for (const [key, bytes] of [
        [expected, "PRIVATE OUTPUT"],
        [solution, "PRIVATE SOLUTION"],
      ]) {
        expect(key).toMatch(/^catalog\/sha256\/[a-f0-9]{64}$/);
        const object = await storage.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        expect(await object.Body?.transformToString()).toBe(bytes);
        const endpoint = process.env.S3_ENDPOINT ?? "http://localhost:9000";
        const anonymousStatus = await new Promise((resolve, reject) => {
          get(new URL(`/${bucket}/${key}`, endpoint), (response) => {
            response.resume();
            resolve(response.statusCode);
          }).on("error", reject);
        });
        expect(anonymousStatus).toBe(403);
      }

      allowValidation = true;
      const first = await publish(3);
      expect(first.statusCode, first.body).toBe(200);
      expect(first.json().data).toEqual({ id, version: 1, revision: 4 });
      const publishRetry = await publish(3);
      expect(publishRetry.statusCode, publishRetry.body).toBe(200);
      expect(publishRetry.json().data).toEqual({ id, version: 1, revision: 4 });
      await vi.waitFor(async () => {
        const result = await app.inject(list);
        expect(result.json().data).toMatchObject([{ id, title: "Pair Sum" }]);
      });
      const publicDetail = await fetch(`${gatewayUrl}${detail}`);
      expect(publicDetail.status).toBe(200);
      expect(await publicDetail.text()).not.toMatch(/PRIVATE|testcases|referenceSolutions|sha256/);

      const slug = `two-pointer-${key}`;
      const harder = await db.problem.create({
        data: {
          slug: `hard-${key}`,
          title: "Hard pair sum",
          source: "ORIGINAL",
          sourceProblemId: `hard-${key}`,
          sourceUrl: "",
          statement: "Find multiple pairs.",
          tags: [],
          constraints: [],
          difficulty: "HARD",
          status: "PUBLISHED",
        },
      });
      const problemIds = [harder.id, id];
      const adminPatterns = "/api/v1/admin/patterns";
      const publicPattern = `/api/v1/patterns/${slug}`;
      const patternBody = {
        title: "Two pointers",
        category: "arrays",
        difficulty: "EASY",
        definition: "Move two positions based on a comparison.",
        complexity: "O(n) time with sorted input.",
        cues: [
          { text: "Check whether the input is sorted.", example: "Find a pair in a sorted array." },
        ],
        antiSignals: ["Input order cannot change and the values are unsorted."],
        pitfalls: ["Stop before using the same index twice."],
        lessons: [
          {
            slug: "movement",
            title: "Choose which end to move",
            markdown: "Move the left index when the sum is too small.",
          },
        ],
        referenceCode: [{ language: "python", code: "left, right = 0, len(values) - 1" }],
      };
      expect(
        (await mutate("POST", adminPatterns, { slug, content: patternBody, problemIds }, userToken))
          .statusCode,
      ).toBe(403);
      const pattern = await mutate("POST", adminPatterns, {
        slug,
        content: patternBody,
        problemIds,
      });
      expect(pattern.statusCode, pattern.body).toBe(201);
      const patternId = pattern.json().data.id;
      expect((await app.inject(publicPattern)).statusCode).toBe(404);
      expect(
        (
          await app.inject({
            url: `${adminPatterns}/${patternId}/preview`,
            cookies: { ll_at: adminToken },
          })
        ).json().data.content.title,
      ).toBe(patternBody.title);
      const patternPublish = (expectedRevision: number) =>
        mutate("POST", `${adminPatterns}/${patternId}/publish`, { expectedRevision });
      expect((await patternPublish(1)).statusCode).toBe(200);
      expect((await app.inject(publicPattern)).json().data).toMatchObject({
        summary: { slug, version: 1 },
        content: patternBody,
      });
      expect(
        (await app.inject(`${publicPattern}/problems?difficulty=EASY`)).json().data,
      ).toMatchObject([{ id }]);
      expect(
        (await app.inject(`${publicPattern}/problems?difficulty=HARD`)).json().data,
      ).toMatchObject([{ id: harder.id }]);
      const firstLinked = (await app.inject(`${publicPattern}/problems?limit=1`)).json();
      expect(firstLinked).toMatchObject({ data: [{ id: harder.id }], meta: { cursor: harder.id } });
      const secondLinked = (
        await app.inject(`${publicPattern}/problems?limit=1&cursor=${harder.id}`)
      ).json();
      expect(secondLinked).toMatchObject({ data: [{ id }], meta: { cursor: null } });
      const filteredProblems = await app.inject(`/api/v1/problems?pattern=${slug}`);
      expect(filteredProblems.statusCode, filteredProblems.body).toBe(200);
      expect(filteredProblems.json().data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id }),
          expect.objectContaining({ id: harder.id }),
        ]),
      );
      const patternList = await app.inject(
        "/api/v1/patterns?category=arrays&difficulty=EASY&sort=-slug",
      );
      expect(patternList.json().data).toEqual(
        expect.arrayContaining([expect.objectContaining({ slug })]),
      );
      expect(
        (
          await mutate("PUT", `${adminPatterns}/${patternId}`, {
            expectedRevision: 1,
            content: { ...patternBody, title: "Revised two pointers" },
            problemIds,
          })
        ).statusCode,
      ).toBe(200);
      expect((await app.inject(publicPattern)).json().data.summary.title).toBe(patternBody.title);
      expect((await patternPublish(1)).statusCode).toBe(409);
      expect((await patternPublish(2)).statusCode).toBe(200);
      expect((await app.inject(publicPattern)).json().data.summary).toMatchObject({
        title: "Revised two pointers",
        version: 2,
      });
      expect(
        await db.patternVersion.findMany({
          where: { patternId },
          orderBy: { version: "asc" },
        }),
      ).toMatchObject([
        { version: 1, publishedBy: actor },
        { version: 2, publishedBy: actor },
      ]);

      const changedContent = { ...content, title: "Revised Pair Sum" };
      expect(
        (await mutate("PUT", `${base}/${id}`, { expectedRevision: 4, content: changedContent }))
          .statusCode,
      ).toBe(200);
      expect((await app.inject(detail)).json().data.title).toBe("Pair Sum");

      let unblockValidation = () => {};
      blockValidation = new Promise<void>((resolve) => {
        unblockValidation = resolve;
      });
      const racingPublish = publish(5);
      try {
        await vi.waitFor(() => expect(validationRequests.at(-1)?.draftRevision).toBe(5));
        expect(
          (
            await mutate("PUT", `${base}/${id}`, {
              expectedRevision: 5,
              content: { ...changedContent, title: "Final Pair Sum" },
            })
          ).statusCode,
        ).toBe(200);
      } finally {
        unblockValidation();
        blockValidation = undefined;
      }
      expect((await racingPublish).statusCode).toBe(409);

      const second = await publish(6);
      expect(second.statusCode, second.body).toBe(200);
      expect(second.json().data).toEqual({ id, version: 2, revision: 7 });
      // A successful publish must be visible even before the outbox is delivered.
      expect((await app.inject(detail)).json().data.title).toBe("Final Pair Sum");
      await vi.waitFor(async () =>
        expect((await app.inject(detail)).json().data.title).toBe("Final Pair Sum"),
      );
      const history = await db.catalogVersion.findMany({
        where: { problemId: id },
        orderBy: { version: "asc" },
      });
      expect(history).toMatchObject([
        { version: 1, publishedBy: actor, snapshot: { content: { title: "Pair Sum" } } },
        { version: 2, publishedBy: actor, snapshot: { content: { title: "Final Pair Sum" } } },
      ]);
      expect((await mutate("DELETE", `${base}/${id}`, { expectedRevision: 7 })).statusCode).toBe(
        200,
      );
      expect((await fetch(`${gatewayUrl}${detail}`)).status).toBe(404);
      expect((await app.inject(list)).json().data).toEqual([]);
      expect(await db.catalogVersion.count({ where: { problemId: id } })).toBe(2);
      const firstPageId = randomUUID();
      const secondPageId = randomUUID();
      const rows = await Promise.all(
        [firstPageId, secondPageId, randomUUID()].map((problemId, index) =>
          db.problem.create({
            data: {
              id: problemId,
              slug: problemId,
              source: "ORIGINAL",
              sourceProblemId: problemId,
              sourceUrl: "",
              title: "Pagination sample",
              statement: "Sample",
              difficulty: "EASY",
              tags: [key],
              patternSlugs: ["two-pointers"],
              status: index === 2 ? "DRAFT" : "PUBLISHED",
            },
          }),
        ),
      );
      const pageUrl = `${gatewayUrl}/api/v1/problems?tag=${key}&q=pagination&limit=1`;
      const pageSchema = z.object({
        data: z.array(problemSummarySchema),
        meta: z.object({ cursor: problemIdSchema.nullable() }),
      });
      const pageOne = pageSchema.parse(await (await fetch(pageUrl)).json());
      const pageTwo = pageSchema.parse(
        await (await fetch(`${pageUrl}&cursor=${pageOne.meta.cursor}`)).json(),
      );
      expect(pageOne.data).toHaveLength(1);
      expect(pageTwo.data).toHaveLength(1);
      expect([pageOne.data[0]?.id, pageTwo.data[0]?.id]).toEqual(
        [firstPageId, secondPageId].sort(),
      );
      expect(pageTwo.meta.cursor).toBeNull();
      expect((await fetch(`${gatewayUrl}/api/v1/problems/${rows[2]?.id}`)).status).toBe(404);
      expect((await fetch(`${pageUrl}&cursor=invalid`)).status).toBe(400);
      const versions = await app.inject({
        url: `${base}/${id}/versions?limit=1`,
        cookies: { ll_at: adminToken },
      });
      expect(versions.statusCode, versions.body).toBe(200);
      expect(versions.json()).toMatchObject({
        data: [{ version: 2, publishedBy: actor }],
        meta: { cursor: 2 },
      });
      const previous = await app.inject({
        url: `${base}/${id}/versions?limit=1&cursor=2`,
        cookies: { ll_at: adminToken },
      });
      expect(previous.json()).toMatchObject({
        data: [{ version: 1, publishedBy: actor }],
        meta: { cursor: null },
      });

      await vi.waitFor(
        () => {
          expect(Buffer.concat(receivedTraces).includes("catalog.cache.invalidate")).toBe(true);
        },
        { timeout: 8_000, interval: 100 },
      );
    } finally {
      for (const close of cleanup.reverse()) await close();
    }
  }, 30_000);
});
