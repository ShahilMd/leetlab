import { signAccessToken } from "@leetlab/auth";
import type { User } from "@leetlab/contracts";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app";
import type { GatewayConfig } from "./config";
import type { IdentityClient } from "./identity-client";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "22222222-2222-4222-8222-222222222222";

const jwtConfig = {
  secret: "gateway-test-secret-that-is-at-least-32-chars",
  issuer: "leetlab-test",
  audience: "leetlab-test-web",
};

const config: GatewayConfig = {
  corsOrigin: "http://localhost:3000",
  rateLimitMax: 1_000,
  trustProxy: false,
  cookieSecure: false,
  ipHashSecret: "gateway-ip-hash-secret-at-least-32-chars",
  accessTtlSeconds: 900,
  refreshTtlSeconds: 30 * 24 * 60 * 60,
  jwt: jwtConfig,
};

const user: User = {
  id: USER_ID,
  email: "ada@example.com",
  name: "Ada",
  role: "USER",
  isVerified: true,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const apps: FastifyInstance[] = [];

function makeIdentity(overrides: Partial<IdentityClient> = {}): IdentityClient {
  return {
    ping: async (message) => ({
      message: `pong:${message}`,
      service: "identity",
      timestamp: "2026-01-01T00:00:00.000Z",
    }),
    register: async () => ({
      userId: USER_ID,
      verificationRequired: true,
      debugVerificationToken: "debug-verification-token-value",
    }),
    verifyEmail: async () => ({ userId: USER_ID }),
    login: async () => ({
      userId: USER_ID,
      accessToken: await signAccessToken(
        { userId: USER_ID, email: user.email, role: "USER" },
        jwtConfig,
      ).then((result) => result.token),
      refreshToken: "refresh-token-value-that-is-long-enough",
      accessExpiresAt: "2026-01-01T00:15:00.000Z",
      refreshExpiresAt: "2026-01-31T00:00:00.000Z",
      user,
    }),
    refresh: async () => ({
      userId: USER_ID,
      accessToken: await signAccessToken(
        { userId: USER_ID, email: user.email, role: "USER" },
        jwtConfig,
      ).then((result) => result.token),
      refreshToken: "rotated-refresh-token-value-long-enough",
      accessExpiresAt: "2026-01-01T00:15:00.000Z",
      refreshExpiresAt: "2026-01-31T00:00:00.000Z",
    }),
    logout: async () => undefined,
    getUser: async () => user,
    requestPasswordReset: async () => ({ accepted: true, debugResetToken: "" }),
    confirmPasswordReset: async () => ({}),
    close: () => undefined,
    ...overrides,
  };
}

function makeApp(
  identity: IdentityClient = makeIdentity(),
  overrides: Partial<GatewayConfig> = {},
  rateLimits?: Parameters<typeof buildApp>[0]["rateLimits"],
): FastifyInstance {
  const app = buildApp({
    identity,
    config: { ...config, ...overrides },
    rateLimits,
  });
  apps.push(app);
  return app;
}

function cookie(response: LightMyRequestResponse, name: string): string | undefined {
  return response.cookies.find((entry) => entry.name === name)?.value;
}

async function csrf(app: FastifyInstance): Promise<{ token: string; cookie: string }> {
  const response = await app.inject({ method: "GET", url: "/api/v1/auth/csrf" });
  const body = response.json();
  return {
    token: body.data.token,
    cookie: cookie(response, "ll_csrf") ?? "",
  };
}

function unsafeHeaders(token: string): Record<string, string> {
  return { "x-csrf-token": token };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("gateway health", () => {
  it("reports liveness without touching dependencies", async () => {
    const app = makeApp(
      makeIdentity({
        ping: async () => {
          throw new Error("should not be called");
        },
      }),
    );

    const response = await app.inject({ method: "GET", url: "/health/live" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("reports readiness with the identity dependency", async () => {
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/health/ready" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok", dependencies: { identity: "identity" } });
  });

  it("returns 503 when identity is down", async () => {
    const app = makeApp(
      makeIdentity({
        ping: async () => {
          throw new Error("connection refused");
        },
      }),
    );

    const response = await app.inject({ method: "GET", url: "/health/ready" });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("UNAVAILABLE");
  });

  it("proxies a typed ping over the gRPC client boundary", async () => {
    const app = makeApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/health/ping",
      payload: { message: "hello" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.message).toBe("pong:hello");
    expect(response.headers["x-request-id"]).toBeTruthy();
  });

  it("rejects an empty ping message with the shared error shape", async () => {
    const app = makeApp(
      makeIdentity({
        ping: async () => {
          throw new Error("should not be called");
        },
      }),
    );

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/health/ping",
      payload: { message: "" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("INVALID_ARGUMENT");
    expect(response.json().error.requestId).toBeTruthy();
  });

  it("maps unknown routes to NOT_FOUND", async () => {
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/nope" });

    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("NOT_FOUND");
  });
});

describe("csrf", () => {
  it("issues a readable CSRF cookie and matching token", async () => {
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/api/v1/auth/csrf" });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.token).toBeTruthy();
    expect(cookie(response, "ll_csrf")).toBe(response.json().data.token);
  });

  it("blocks a state-changing request without a token", async () => {
    const app = makeApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "ada@example.com", password: "Password12345" },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("FORBIDDEN");
  });

  it("blocks a token sent from another origin", async () => {
    const app = makeApp();
    const { token, cookie: csrfCookie } = await csrf(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      cookies: { ll_csrf: csrfCookie },
      headers: { ...unsafeHeaders(token), origin: "https://evil.example" },
      payload: { email: "ada@example.com", password: "Password12345" },
    });

    expect(response.statusCode).toBe(403);
  });
});

describe("auth routes", () => {
  it("registers a user and exposes the dev token only when identity returns it", async () => {
    const app = makeApp();
    const { token, cookie: csrfCookie } = await csrf(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      cookies: { ll_csrf: csrfCookie },
      headers: unsafeHeaders(token),
      payload: { email: "ada@example.com", name: "Ada", password: "CorrectHorseBattery1" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data).toMatchObject({
      userId: USER_ID,
      verificationRequired: true,
      debugVerificationToken: "debug-verification-token-value",
    });
  });

  it("verifies an email token", async () => {
    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/auth/verify-email/abcdefghijklmnop",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.userId).toBe(USER_ID);
  });

  it("logs in and sets httpOnly access and refresh cookies", async () => {
    const app = makeApp();
    const { token, cookie: csrfCookie } = await csrf(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      cookies: { ll_csrf: csrfCookie },
      headers: unsafeHeaders(token),
      payload: { email: "ada@example.com", password: "CorrectHorseBattery1" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.user).toMatchObject({ id: USER_ID, email: "ada@example.com" });

    const access = response.cookies.find((entry) => entry.name === "ll_at");
    const refresh = response.cookies.find((entry) => entry.name === "ll_rt");
    expect(access?.httpOnly).toBe(true);
    expect(refresh?.httpOnly).toBe(true);
    expect(access?.sameSite).toBe("Lax");
    expect(refresh?.sameSite).toBe("Lax");
  });

  it("returns the current user with a valid access cookie", async () => {
    const app = makeApp();
    const accessToken = await signAccessToken(
      { userId: USER_ID, email: user.email, role: "USER" },
      jwtConfig,
    );

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      cookies: { ll_at: accessToken.token },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.user).toMatchObject({ id: USER_ID, email: "ada@example.com" });
  });

  it("rejects /me without a session", async () => {
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/api/v1/auth/me" });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("UNAUTHORIZED");
  });

  it("rotates cookies on refresh", async () => {
    const app = makeApp();
    const { token, cookie: csrfCookie } = await csrf(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: { ll_csrf: csrfCookie, ll_rt: "old-refresh-token-value-long-enough" },
      headers: unsafeHeaders(token),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.rotated).toBe(true);
    expect(cookie(response, "ll_rt")).toBe("rotated-refresh-token-value-long-enough");
  });

  it("clears cookies on logout", async () => {
    const app = makeApp();
    const { token, cookie: csrfCookie } = await csrf(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      cookies: { ll_csrf: csrfCookie, ll_rt: "old-refresh-token-value-long-enough" },
      headers: unsafeHeaders(token),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.loggedOut).toBe(true);
    expect(cookie(response, "ll_at")).toBe("");
    expect(cookie(response, "ll_rt")).toBe("");
  });

  it("accepts a password reset request without revealing account existence", async () => {
    const app = makeApp(
      makeIdentity({
        requestPasswordReset: async () => ({ accepted: true, debugResetToken: "" }),
      }),
    );
    const { token, cookie: csrfCookie } = await csrf(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password-reset/request",
      cookies: { ll_csrf: csrfCookie },
      headers: unsafeHeaders(token),
      payload: { email: "missing@example.com" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.accepted).toBe(true);
  });

  it("confirms a password reset and clears cookies", async () => {
    const app = makeApp();
    const { token, cookie: csrfCookie } = await csrf(app);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password-reset/confirm",
      cookies: { ll_csrf: csrfCookie, ll_rt: "old-refresh-token-value-long-enough" },
      headers: unsafeHeaders(token),
      payload: { token: "abcdefghijklmnop", password: "BrandNewPassword1" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.reset).toBe(true);
    expect(cookie(response, "ll_rt")).toBe("");
  });
});

describe("rate limits", () => {
  it("limits login attempts per IP", async () => {
    const app = makeApp(makeIdentity(), {}, { login: 2 });
    const { token, cookie: csrfCookie } = await csrf(app);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        cookies: { ll_csrf: csrfCookie },
        headers: unsafeHeaders(token),
        payload: { email: "ada@example.com", password: "CorrectHorseBattery1" },
      });
      expect(response.statusCode).toBe(200);
    }

    const limited = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      cookies: { ll_csrf: csrfCookie },
      headers: unsafeHeaders(token),
      payload: { email: "ada@example.com", password: "CorrectHorseBattery1" },
    });

    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe("RESOURCE_EXHAUSTED");
  });
});

describe("authorization matrix", () => {
  it("denies USER tokens on admin routes", async () => {
    const app = makeApp();
    const { token } = await signAccessToken(
      { userId: USER_ID, email: user.email, role: "USER" },
      jwtConfig,
    );

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ping",
      cookies: { ll_at: token },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("FORBIDDEN");
  });

  it("allows ADMIN tokens on admin routes", async () => {
    const app = makeApp();
    const { token } = await signAccessToken(
      { userId: ADMIN_ID, email: "admin@example.com", role: "ADMIN" },
      jwtConfig,
    );

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ping",
      cookies: { ll_at: token },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ ok: true, role: "ADMIN", userId: ADMIN_ID });
  });

  it("rejects anonymous admin access with 401", async () => {
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/api/v1/admin/ping" });

    expect(response.statusCode).toBe(401);
  });
});

describe("public problem catalog", () => {
  const problemId = "33333333-3333-4333-8333-333333333333";
  const summary = {
    id: problemId,
    slug: "pair-sum",
    title: "Pair Sum",
    difficulty: "EASY",
    source: "ORIGINAL",
    sourceUrl: "",
    tags: ["arrays"],
  };

  it("allowlists public fields on list and detail and validates list input", async () => {
    const privateFields = { testcases: ["private test"], referenceSolutions: ["private solution"] };
    const listProblems = vi.fn(async () => ({
      problems: [{ ...summary, ...privateFields }],
      nextCursor: problemId,
    }));
    const app = buildApp({
      identity: makeIdentity(),
      config,
      catalog: {
        listProblems,
        getProblem: async () => ({
          summary,
          statement: "Find a pair.",
          constraints: [],
          examples: [{ input: "1 2", output: "3", explanation: "" }],
          templates: [],
          ...privateFields,
        }),
      },
    });
    apps.push(app);

    const list = await app.inject("/api/v1/problems?difficulty=EASY&limit=1");
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual({
      data: [summary],
      meta: { requestId: expect.any(String), cursor: problemId },
    });
    expect(listProblems).toHaveBeenCalledWith(
      expect.objectContaining({ difficulty: "EASY", limit: 1 }),
    );

    const detail = await app.inject(`/api/v1/problems/${problemId}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data).toEqual({
      ...summary,
      statement: "Find a pair.",
      constraints: [],
      examples: [{ input: "1 2", output: "3", explanation: "" }],
      templates: [],
    });

    const invalid = await app.inject("/api/v1/problems?limit=101");
    expect(invalid.statusCode).toBe(400);
    expect(listProblems).toHaveBeenCalledTimes(1);
  });
});
