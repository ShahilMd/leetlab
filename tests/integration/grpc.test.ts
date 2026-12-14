import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../apps/gateway/src/app";
import type { GatewayConfig } from "../../apps/gateway/src/config";
import { createIdentityClient } from "../../apps/gateway/src/identity-client";
import { MemoryEventPublisher } from "../../services/identity/src/events";
import { MemoryIdentityRepository } from "../../services/identity/src/repository/memory";
import { bindServer, createIdentityServer } from "../../services/identity/src/server";
import { IdentityService } from "../../services/identity/src/service";

const jwt = {
  secret: "transport-secret-that-is-at-least-32-characters",
  issuer: "leetlab-integration",
  audience: "leetlab-integration-web",
};

const config: GatewayConfig = {
  corsOrigin: "http://localhost:3000",
  rateLimitMax: 10_000,
  trustProxy: false,
  cookieSecure: false,
  ipHashSecret: "transport-ip-hash-secret-at-least-32-characters",
  accessTtlSeconds: 900,
  refreshTtlSeconds: 30 * 24 * 60 * 60,
  jwt,
};

const service = new IdentityService({
  repository: new MemoryIdentityRepository(),
  publisher: new MemoryEventPublisher(),
  jwt,
  accessTtlSeconds: config.accessTtlSeconds,
  refreshTtlSeconds: config.refreshTtlSeconds,
  verificationTtlSeconds: 24 * 60 * 60,
  resetTtlSeconds: 60 * 60,
  exposeDevTokens: false,
});

const server = createIdentityServer({ service });
let client: ReturnType<typeof createIdentityClient>;

beforeAll(async () => {
  const port = await bindServer(server, "127.0.0.1:0");
  client = createIdentityClient(`127.0.0.1:${port}`);
});

afterAll(async () => {
  client.close();
  await new Promise<void>((resolve) => server.tryShutdown(() => resolve()));
});

describe("gateway -> identity over gRPC", () => {
  it("serves a request end to end through the real transport", async () => {
    const app = buildApp({ identity: client, config });

    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/health/ping",
        payload: { message: "integration" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().data).toMatchObject({
        message: "pong:integration",
        service: "identity",
      });
    } finally {
      await app.close();
    }
  });

  it("rejects malformed input with the shared error shape", async () => {
    const app = buildApp({ identity: client, config });

    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/health/ping",
        payload: { message: "" },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("INVALID_ARGUMENT");
    } finally {
      await app.close();
    }
  });
});
