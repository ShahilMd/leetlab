import { signAccessToken, verifyAccessToken } from "@leetlab/auth";
import { SUBJECTS } from "@leetlab/contracts";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../apps/gateway/src/app";
import type { GatewayConfig } from "../../apps/gateway/src/config";
import { createIdentityClient } from "../../apps/gateway/src/identity-client";
import { MemoryEventPublisher } from "../../services/identity/src/events";
import { MemoryIdentityRepository } from "../../services/identity/src/repository/memory";
import { bindServer, createIdentityServer } from "../../services/identity/src/server";
import { IdentityService } from "../../services/identity/src/service";

const jwt = {
  secret: "integration-secret-that-is-at-least-32-chars-long",
  issuer: "leetlab-integration",
  audience: "leetlab-integration-web",
};

const config: GatewayConfig = {
  corsOrigin: "http://localhost:3000",
  rateLimitMax: 1_000,
  trustProxy: false,
  cookieSecure: false,
  ipHashSecret: "integration-ip-hash-secret-at-least-32-chars",
  accessTtlSeconds: 900,
  refreshTtlSeconds: 30 * 24 * 60 * 60,
  jwt,
};

const repository = new MemoryIdentityRepository();
const publisher = new MemoryEventPublisher();

let server: ReturnType<typeof createIdentityServer>;
let identityClient: ReturnType<typeof createIdentityClient>;
let app: FastifyInstance;

interface CookieJar {
  [name: string]: string;
}

function readCookies(response: LightMyRequestResponse, jar: CookieJar): CookieJar {
  const next: CookieJar = { ...jar };
  for (const entry of response.cookies) {
    if (entry.value === undefined) continue;
    if (entry.value === "") {
      delete next[entry.name];
      continue;
    }
    next[entry.name] = entry.value;
  }
  return next;
}

async function request(
  options: {
    method: "GET" | "POST";
    url: string;
    payload?: Record<string, unknown>;
    csrfToken?: string;
  },
  jar: CookieJar,
): Promise<{ response: LightMyRequestResponse; jar: CookieJar }> {
  const headers: Record<string, string> = {};
  if (options.csrfToken) headers["x-csrf-token"] = options.csrfToken;

  const response = await app.inject({
    method: options.method,
    url: options.url,
    payload: options.payload,
    cookies: jar,
    headers,
  });

  return { response, jar: readCookies(response, jar) };
}

async function getCsrf(jar: CookieJar): Promise<{ token: string; jar: CookieJar }> {
  const { response, jar: next } = await request({ method: "GET", url: "/api/v1/auth/csrf" }, jar);
  expect(response.statusCode).toBe(200);
  return { token: response.json().data.token as string, jar: next };
}

beforeAll(async () => {
  const service = new IdentityService({
    repository,
    publisher,
    jwt,
    accessTtlSeconds: config.accessTtlSeconds,
    refreshTtlSeconds: config.refreshTtlSeconds,
    verificationTtlSeconds: 24 * 60 * 60,
    resetTtlSeconds: 60 * 60,
    exposeDevTokens: true,
  });

  server = createIdentityServer({ service });
  const port = await bindServer(server, "127.0.0.1:0");

  identityClient = createIdentityClient(`127.0.0.1:${port}`);
  app = buildApp({ identity: identityClient, config });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  identityClient.close();
  await new Promise<void>((resolve) => server.tryShutdown(() => resolve()));
});

describe("auth flow over gRPC", () => {
  it("completes register → verify → login → refresh → logout", async () => {
    let jar: CookieJar = {};
    const email = "flow@example.com";
    const password = "CorrectHorseBattery1";

    const csrf = await getCsrf(jar);
    jar = csrf.jar;

    const registered = await request(
      {
        method: "POST",
        url: "/api/v1/auth/register",
        payload: { email, name: "Flow", password },
        csrfToken: csrf.token,
      },
      jar,
    );
    expect(registered.response.statusCode).toBe(201);
    const verificationToken = registered.response.json().data.debugVerificationToken as string;
    expect(verificationToken).toBeTruthy();
    jar = registered.jar;

    const verified = await request(
      { method: "GET", url: `/api/v1/auth/verify-email/${verificationToken}` },
      jar,
    );
    expect(verified.response.statusCode).toBe(200);
    jar = verified.jar;

    const logged = await request(
      {
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email, password },
        csrfToken: csrf.token,
      },
      jar,
    );
    expect(logged.response.statusCode).toBe(200);
    expect(logged.response.json().data.user).toMatchObject({ email, isVerified: true });
    expect(logged.jar.ll_at).toBeTruthy();
    expect(logged.jar.ll_rt).toBeTruthy();
    jar = logged.jar;

    const claims = await verifyAccessToken(logged.jar.ll_at as string, jwt);
    expect(claims.sub).toBe(logged.response.json().data.user.id);
    expect(claims.expiresAt - claims.issuedAt).toBe(900);

    const me = await request({ method: "GET", url: "/api/v1/auth/me" }, jar);
    expect(me.response.statusCode).toBe(200);
    expect(me.response.json().data.user.email).toBe(email);
    jar = me.jar;

    const refreshed = await request(
      { method: "POST", url: "/api/v1/auth/refresh", csrfToken: csrf.token },
      jar,
    );
    expect(refreshed.response.statusCode).toBe(200);
    expect(refreshed.jar.ll_rt).not.toBe(logged.jar.ll_rt);
    jar = refreshed.jar;

    // Replay of the rotated-out token revokes the whole session family.
    const replay = await request(
      {
        method: "POST",
        url: "/api/v1/auth/refresh",
        csrfToken: csrf.token,
      },
      { ...jar, ll_rt: logged.jar.ll_rt as string },
    );
    expect(replay.response.statusCode).toBe(401);
    expect(replay.response.json().error.code).toBe("UNAUTHORIZED");

    const afterReplay = await request(
      { method: "POST", url: "/api/v1/auth/refresh", csrfToken: csrf.token },
      jar,
    );
    expect(afterReplay.response.statusCode).toBe(401);

    const loggedOut = await request(
      { method: "POST", url: "/api/v1/auth/logout", csrfToken: csrf.token },
      jar,
    );
    expect(loggedOut.response.statusCode).toBe(200);
    expect(loggedOut.jar.ll_at).toBeUndefined();
    expect(loggedOut.jar.ll_rt).toBeUndefined();
  });

  it("resets a password and revokes every session", async () => {
    let jar: CookieJar = {};
    const csrf = await getCsrf(jar);
    jar = csrf.jar;

    const requested = await request(
      {
        method: "POST",
        url: "/api/v1/auth/password-reset/request",
        payload: { email: "flow@example.com" },
        csrfToken: csrf.token,
      },
      jar,
    );
    expect(requested.response.statusCode).toBe(200);
    expect(requested.response.json().data.accepted).toBe(true);
    jar = requested.jar;

    const resetToken = requested.response.json().data.debugResetToken as string;
    expect(resetToken).toBeTruthy();

    const confirmed = await request(
      {
        method: "POST",
        url: "/api/v1/auth/password-reset/confirm",
        payload: { token: resetToken, password: "CompletelyNew1Secret" },
        csrfToken: csrf.token,
      },
      jar,
    );
    expect(confirmed.response.statusCode).toBe(200);
    expect(confirmed.response.json().data.reset).toBe(true);
    expect(confirmed.jar.ll_at).toBeUndefined();
    jar = confirmed.jar;

    const stale = await request(
      {
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email: "flow@example.com", password: "CorrectHorseBattery1" },
        csrfToken: csrf.token,
      },
      jar,
    );
    expect(stale.response.statusCode).toBe(401);

    const fresh = await request(
      {
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email: "flow@example.com", password: "CompletelyNew1Secret" },
        csrfToken: csrf.token,
      },
      jar,
    );
    expect(fresh.response.statusCode).toBe(200);
    expect(fresh.jar.ll_at).toBeTruthy();
  });

  it("stores only refresh token hashes", async () => {
    expect(repository.sessions.size).toBeGreaterThan(0);
    for (const session of repository.sessions.values()) {
      expect(session.refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(session.refreshTokenHash.length).toBe(64);
    }

    const emailEvents = publisher.events.filter(
      (event) => event.subject === SUBJECTS.emailRequested,
    );
    expect(emailEvents.length).toBeGreaterThan(0);

    const emailPayloads = emailEvents.map((event) => JSON.stringify(event.payload));
    for (const session of repository.sessions.values()) {
      expect(emailPayloads.some((payload) => payload.includes(session.refreshTokenHash))).toBe(
        false,
      );
    }

    // The verification token is delivered out of band, never in the session row.
    for (const event of emailEvents) {
      const vars = event.payload.vars as Record<string, string> | undefined;
      expect(typeof vars?.token).toBe("string");
    }
  });

  it("publishes lifecycle and email events to NATS subjects", () => {
    const subjects = publisher.events.map((event) => event.subject);
    expect(subjects).toContain(SUBJECTS.identityUserRegistered);
    expect(subjects).toContain(SUBJECTS.identityUserVerified);
    expect(subjects).toContain(SUBJECTS.emailRequested);
    expect(subjects).toContain(SUBJECTS.identityPasswordResetRequested);
  });
  it("enforces CSRF on state-changing routes", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "flow@example.com", password: "CorrectHorseBattery1" },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("FORBIDDEN");
  });

  it("enforces the authorization matrix", async () => {
    const { token: userToken } = await signAccessToken(
      {
        userId: "33333333-3333-4333-8333-333333333333",
        email: "user@example.com",
        role: "USER",
      },
      jwt,
    );
    const { token: adminToken } = await signAccessToken(
      {
        userId: "44444444-4444-4444-8444-444444444444",
        email: "admin@example.com",
        role: "ADMIN",
      },
      jwt,
    );

    const anonymous = await app.inject({ method: "GET", url: "/api/v1/admin/ping" });
    expect(anonymous.statusCode).toBe(401);

    const user = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ping",
      cookies: { ll_at: userToken },
    });
    expect(user.statusCode).toBe(403);

    const admin = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ping",
      cookies: { ll_at: adminToken },
    });
    expect(admin.statusCode).toBe(200);
    expect(admin.json().data.role).toBe("ADMIN");
  });

  it("keeps the integration fixture on the documented Slice 1 defaults", () => {
    expect(config.accessTtlSeconds).toBe(900);
    expect(config.refreshTtlSeconds).toBe(30 * 24 * 60 * 60);
    expect(config.ipHashSecret.length).toBeGreaterThanOrEqual(32);
  });
});
