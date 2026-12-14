import { isSecureCookie } from "@leetlab/auth";
import { loadDotenv } from "@leetlab/config";
import { createLogger, startTelemetry } from "@leetlab/observability";
import { buildApp } from "./app";
import { createCatalogAdminClient } from "./catalog-admin-client";
import { createCatalogClient } from "./catalog-client";
import type { GatewayConfig } from "./config";
import { loadGatewayEnv } from "./env";
import { createIdentityClient } from "./identity-client";
import { createPatternClient } from "./pattern-client";
import { createPracticeClient } from "./practice-client";

loadDotenv();

const env = loadGatewayEnv();
const logger = createLogger({
  service: "gateway",
  level: env.LOG_LEVEL,
});

startTelemetry("gateway", env.OTEL_ENABLED);

const config: GatewayConfig = {
  corsOrigin: env.GATEWAY_CORS_ORIGIN,
  rateLimitMax: env.GATEWAY_RATE_LIMIT_MAX,
  trustProxy: env.GATEWAY_TRUST_PROXY,
  cookieSecure: isSecureCookie(env.NODE_ENV, env.GATEWAY_COOKIE_SECURE),
  ipHashSecret: env.GATEWAY_IP_HASH_SECRET,
  accessTtlSeconds: env.AUTH_ACCESS_TTL_SECONDS,
  refreshTtlSeconds: env.AUTH_REFRESH_TTL_SECONDS,
  jwt: {
    secret: env.AUTH_JWT_SECRET,
    issuer: env.AUTH_JWT_ISSUER,
    audience: env.AUTH_JWT_AUDIENCE,
  },
};

const identity = createIdentityClient(env.IDENTITY_GRPC_URL);
const catalog = createCatalogClient(env.CATALOG_GRPC_URL);
const catalogAdmin = createCatalogAdminClient(env.CATALOG_GRPC_URL);
const practice = env.PRACTICE_GRPC_URL ? createPracticeClient(env.PRACTICE_GRPC_URL) : undefined;
const patterns = createPatternClient(env.CATALOG_GRPC_URL);
const app = buildApp({
  patterns,
  practice,
  catalogAdmin,
  catalog,
  identity,
  config,
  logger,
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "shutting down");
  await app.close();
  identity.close();
  patterns.close();
  catalog.close();
  catalogAdmin.close();
  practice?.close();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: env.GATEWAY_HOST, port: env.GATEWAY_PORT });
  logger.info({ port: env.GATEWAY_PORT }, "gateway listening");
} catch (error) {
  logger.fatal({ err: error }, "gateway failed to start");
  process.exit(1);
}
