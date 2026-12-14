import { loadDotenv } from "@leetlab/config";
import { createLogger, startTelemetry } from "@leetlab/observability";
import { connect } from "nats";
import { PrismaClient } from "../node_modules/.prisma/practice-client/index.js";
import { loadPracticeEnv } from "./env";
import { startExecutionPublisher } from "./events";
import { registerExecutionJobs } from "./execution-rpc";
import { createExecutionRepository } from "./repository/execution";
import { createExecutionOutbox, createSubmissionRepository } from "./repository/prisma";
import { bindServer, createPracticeServer } from "./server";
import { PracticeService } from "./service";

loadDotenv();

if (process.env.PRACTICE_DATABASE_URL) {
  const env = loadPracticeEnv();
  const logger = createLogger({ service: "practice", level: env.LOG_LEVEL });
  startTelemetry("practice", env.OTEL_ENABLED);

  const db = new PrismaClient();
  const service = new PracticeService(createSubmissionRepository(db));
  const server = createPracticeServer(service, {
    secret: env.AUTH_JWT_SECRET,
    issuer: env.AUTH_JWT_ISSUER,
    audience: env.AUTH_JWT_AUDIENCE,
  });
  if (env.EXECUTION_VALIDATION_SECRET) {
    registerExecutionJobs(server, createExecutionRepository(db), env.EXECUTION_VALIDATION_SECRET);
  }
  await db.$connect();
  const nats = await connect({
    servers: env.NATS_URL,
    name: "practice-service",
    maxReconnectAttempts: -1,
  });
  const closePublisher = await startExecutionPublisher(nats, createExecutionOutbox(db), logger);
  const port = await bindServer(server, `${env.PRACTICE_GRPC_HOST}:${env.PRACTICE_GRPC_PORT}`);
  logger.info({ port }, "practice gRPC listening");

  async function shutdown() {
    await new Promise<void>((resolve) => server.tryShutdown(() => resolve()));
    await closePublisher();
    await nats.drain();
    await db.$disconnect();
  }
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
} else {
  createLogger({ service: "practice" }).info("practice is disabled; no database configured");
}
