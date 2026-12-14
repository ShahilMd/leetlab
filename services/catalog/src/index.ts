import { S3Client } from "@aws-sdk/client-s3";
import { ServerCredentials } from "@grpc/grpc-js";
import { authEnvSchema, baseEnvSchema, booleanFromEnv, loadDotenv, loadEnv } from "@leetlab/config";
import { createLogger } from "@leetlab/observability";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { Redis } from "ioredis";
import { connect } from "nats";
import { z } from "zod";
import { PrismaClient } from "../node_modules/.prisma/catalog-client/index.js";
import { registerAdminRpc } from "./admin-rpc";
import { createCatalogAuthoring } from "./authoring";
import { createBlobStore } from "./blob-store";
import { createCatalogCache, invalidateCatalogCache } from "./cache";
import { startCatalogEvents } from "./catalog-events";
import { createReferenceValidator } from "./reference-validator";
import { createCatalogRepository } from "./repository";
import { createCatalogServer } from "./server";

loadDotenv();

const env = loadEnv(
  baseEnvSchema.merge(authEnvSchema).extend({
    REDIS_URL: z.url().default("redis://localhost:6379"),
    NATS_URL: z.url().default("nats://localhost:4222"),
    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().min(1),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_FORCE_PATH_STYLE: booleanFromEnv(false),
    CATALOG_VALIDATION_GRPC_URL: z.string().min(1).optional(),
    CATALOG_DATABASE_URL: z.url(),
    CATALOG_GRPC_HOST: z.string().min(1).default("127.0.0.1"),
    CATALOG_GRPC_PORT: z.coerce.number().int().min(1).max(65535).default(50052),
  }),
);
const logger = createLogger({ service: "catalog", level: env.LOG_LEVEL });
const telemetry = env.OTEL_ENABLED
  ? new NodeSDK({ serviceName: "catalog", traceExporter: new OTLPTraceExporter() })
  : undefined;
telemetry?.start();

const db = new PrismaClient();
const redis = new Redis(env.REDIS_URL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 0,
  commandTimeout: 75,
});
redis.on("error", (error) => logger.warn({ err: error }, "catalog Redis unavailable"));

const storage = new S3Client({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
  credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
});
const validator = createReferenceValidator(env.CATALOG_VALIDATION_GRPC_URL);
const authoring = createCatalogAuthoring(db, createBlobStore(storage, env.S3_BUCKET), validator);
const repository = createCatalogCache(redis, createCatalogRepository(db));
const server = createCatalogServer(repository, logger);
registerAdminRpc(
  server,
  authoring,
  {
    secret: env.AUTH_JWT_SECRET,
    issuer: env.AUTH_JWT_ISSUER,
    audience: env.AUTH_JWT_AUDIENCE,
  },
  logger,
);
let closeEvents: (() => Promise<void>) | undefined;
let nats: Awaited<ReturnType<typeof connect>> | undefined;
const address = `${env.CATALOG_GRPC_HOST}:${env.CATALOG_GRPC_PORT}`;

try {
  await db.$connect();
  nats = await connect({
    servers: env.NATS_URL,
    name: "catalog-service",
    maxReconnectAttempts: -1,
  });
  closeEvents = await startCatalogEvents(db, nats, () => invalidateCatalogCache(redis), logger);
  await new Promise<void>((resolve, reject) =>
    server.bindAsync(address, ServerCredentials.createInsecure(), (error) => {
      if (error) reject(error);
      else resolve();
    }),
  );
  logger.info({ address }, "catalog listening");
} catch (error) {
  logger.fatal({ err: error }, "catalog failed to start");
  await closeDependencies();
  process.exit(1);
}

async function closeDependencies() {
  try {
    await closeEvents?.();
    await nats?.drain();
  } finally {
    redis.disconnect();
    storage.destroy();
    validator.close();
    await Promise.all([db.$disconnect(), telemetry?.shutdown()]);
  }
}

function shutdown(): void {
  server.tryShutdown(() => {
    void closeDependencies().catch((error) => {
      logger.error({ err: error }, "catalog shutdown failed");
      process.exitCode = 1;
    });
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
