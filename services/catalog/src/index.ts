import { S3Client } from "@aws-sdk/client-s3";
import { loadDotenv } from "@leetlab/config";
import { createLogger } from "@leetlab/observability";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { Redis } from "ioredis";
import { connect } from "nats";
import { PrismaClient } from "../node_modules/.prisma/catalog-client/index.js";
import { createBlobStore } from "./blob-store";
import { createCatalogCache, createCatalogReadCache, invalidateCatalogCache } from "./cache";
import { startCatalogEvents } from "./catalog-events";
import { loadCatalogEnv } from "./env";
import { registerCatalogExecution } from "./execution-rpc";
import { registerPatternRpc } from "./pattern-rpc";
import { createReferenceValidator } from "./reference-validator";
import { createAuthoringRepository } from "./repository/authoring";
import { createCatalogExecutionRepository } from "./repository/execution";
import { createCatalogOutbox } from "./repository/outbox";
import { createPatternRepository } from "./repository/patterns";
import { createCatalogRepository, readCatalogVersion } from "./repository/prisma";
import { bindServer, createCatalogServer } from "./server";
import { CatalogService, createCatalogAuthoring } from "./service";

loadDotenv();

const env = loadCatalogEnv();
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
const validator = createReferenceValidator(
  env.CATALOG_VALIDATION_GRPC_URL,
  env.EXECUTION_VALIDATION_SECRET,
);
const authoring = createCatalogAuthoring(
  createAuthoringRepository(db),
  createBlobStore(storage, env.S3_BUCKET),
  validator,
);
const repository = createCatalogCache(redis, createCatalogRepository(db), () =>
  readCatalogVersion(db),
);
const jwt = {
  secret: env.AUTH_JWT_SECRET,
  issuer: env.AUTH_JWT_ISSUER,
  audience: env.AUTH_JWT_AUDIENCE,
};
const server = createCatalogServer({
  service: new CatalogService(repository, authoring),
  logger,
  jwt,
  checkReady: () => readCatalogVersion(db),
});
registerPatternRpc(
  server,
  createPatternRepository(db),
  createCatalogReadCache(redis, () => readCatalogVersion(db)),
  jwt,
  logger,
);
if (env.EXECUTION_VALIDATION_SECRET) {
  registerCatalogExecution(
    server,
    createCatalogExecutionRepository(db),
    env.EXECUTION_VALIDATION_SECRET,
  );
}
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
  closeEvents = await startCatalogEvents(
    createCatalogOutbox(db),
    nats,
    () => invalidateCatalogCache(redis),
    logger,
  );
  await bindServer(server, address);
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
