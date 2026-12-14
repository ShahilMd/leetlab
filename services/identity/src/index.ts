import { loadDotenv } from "@leetlab/config";
import { createLogger, startTelemetry } from "@leetlab/observability";
import { PrismaClient } from "@prisma/client";
import { loadIdentityEnv } from "./env";
import { createNatsEventPublisher } from "./events";
import { PrismaIdentityRepository } from "./repository/prisma";
import { bindServer, createIdentityServer } from "./server";
import { IdentityService } from "./service";

loadDotenv();

const env = loadIdentityEnv();
const logger = createLogger({
  service: "identity",
  level: env.LOG_LEVEL,
});

startTelemetry("identity", env.OTEL_ENABLED);

const prisma = new PrismaClient({
  log: ["warn", "error"],
});

const publisher = await createNatsEventPublisher({
  url: env.NATS_URL,
  logger,
});

const service = new IdentityService({
  repository: new PrismaIdentityRepository(prisma),
  publisher,
  jwt: {
    secret: env.AUTH_JWT_SECRET,
    issuer: env.AUTH_JWT_ISSUER,
    audience: env.AUTH_JWT_AUDIENCE,
  },
  accessTtlSeconds: env.AUTH_ACCESS_TTL_SECONDS,
  refreshTtlSeconds: env.AUTH_REFRESH_TTL_SECONDS,
  verificationTtlSeconds: env.AUTH_VERIFICATION_TTL_SECONDS,
  resetTtlSeconds: env.AUTH_RESET_TTL_SECONDS,
  exposeDevTokens: env.AUTH_EXPOSE_DEV_TOKENS,
  logger,
});

const server = createIdentityServer({ service, logger });
const port = await bindServer(server, `${env.IDENTITY_GRPC_HOST}:${env.IDENTITY_GRPC_PORT}`);
logger.info({ port }, "identity gRPC listening");

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "shutting down");
  await new Promise<void>((resolve) => server.tryShutdown(() => resolve()));
  await publisher.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
