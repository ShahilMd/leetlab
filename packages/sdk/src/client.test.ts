import { describe, expect, it, vi } from "vitest";
import { type ApiError, createApiClient, isApiError } from "./client";

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  credentials: "include" | "same-origin" | "omit" | undefined;
  body?: string;
}

interface RecorderOptions {
  /** Overrides the default `/api/v1/auth/csrf` reply. */
  onCsrf?: (request: RecordedRequest) => Response;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function csrfResponse(token: string): Response {
  return jsonResponse(200, { data: { token }, meta: { requestId: "csrf" } });
}

function recorder(
  handler: (request: RecordedRequest) => Response,
  options: RecorderOptions = {},
): { requests: RecordedRequest[]; fetchImpl: typeof fetch } {
  const requests: RecordedRequest[] = [];

  const fetchImpl: typeof fetch = async (input, init) => {
    const headers: Record<string, string> = {};
    for (const [name, value] of new Headers(init?.headers).entries()) headers[name] = value;

    const request: RecordedRequest = {
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      credentials: init?.credentials,
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    requests.push(request);

    if (request.url.endsWith("/api/v1/auth/csrf")) {
      return options.onCsrf ? options.onCsrf(request) : csrfResponse("csrf-default");
    }

    return handler(request);
  };

  return { requests, fetchImpl };
}

describe("sdk client", () => {
  it("bootstraps the CSRF token and attaches it to state-changing calls", async () => {
    const { requests, fetchImpl } = recorder(() =>
      jsonResponse(200, { data: { reset: true }, meta: { requestId: "r2" } }),
    );

    const client = createApiClient({ baseUrl: "http://gateway.test", fetchImpl });
    await client.request("post", "/api/v1/auth/logout");

    expect(requests).toHaveLength(2);
    expect(requests[0]?.url).toBe("http://gateway.test/api/v1/auth/csrf");
    expect(requests[0]?.method).toBe("get");
    expect(requests[1]?.method).toBe("post");
    expect(requests[1]?.headers["x-csrf-token"]).toBe("csrf-default");
    expect(requests[1]?.body).toBeUndefined();
    expect(requests[1]?.credentials).toBe("include");
  });

  it("caches the CSRF token across state-changing calls", async () => {
    const { requests, fetchImpl } = recorder(() =>
      jsonResponse(200, { data: { accepted: true }, meta: { requestId: "r" } }),
    );

    const client = createApiClient({ baseUrl: "http://gateway.test", fetchImpl });
    await client.request("post", "/api/v1/auth/password-reset/request", {
      body: { email: "a@b.co" },
    });
    await client.request("post", "/api/v1/auth/logout");

    expect(requests.filter((request) => request.url.endsWith("/csrf"))).toHaveLength(1);
    expect(requests.filter((request) => request.headers["x-csrf-token"])).toHaveLength(2);
  });

  it("refreshes once on 401 and retries the original call", async () => {
    let refreshed = false;
    const { requests, fetchImpl } = recorder((request) => {
      if (request.url.endsWith("/api/v1/auth/refresh")) {
        refreshed = true;
        return jsonResponse(200, { data: { user: { id: "u1" } }, meta: { requestId: "r" } });
      }
      if (!refreshed) {
        return jsonResponse(401, {
          error: { code: "UNAUTHORIZED", message: "Session expired", requestId: "r" },
        });
      }
      return jsonResponse(200, { data: { user: { id: "u1" } }, meta: { requestId: "r" } });
    });

    const client = createApiClient({
      baseUrl: "http://gateway.test",
      fetchImpl,
      refresh: async () => true,
    });

    const response = await client.request("get", "/api/v1/auth/me");
    expect(response.data.user.id).toBe("u1");
    expect(requests.filter((request) => request.url.endsWith("/api/v1/auth/me"))).toHaveLength(2);
    expect(requests.filter((request) => request.url.endsWith("/api/v1/auth/refresh"))).toHaveLength(
      1,
    );
  });

  it("does not retry when the refresh callback reports failure", async () => {
    const { requests, fetchImpl } = recorder(() =>
      jsonResponse(401, { error: { code: "UNAUTHORIZED", message: "Session expired" } }),
    );

    const client = createApiClient({
      baseUrl: "http://gateway.test",
      fetchImpl,
      refresh: async () => false,
    });

    await expect(client.request("get", "/api/v1/auth/me")).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
    });
    expect(requests.filter((request) => request.url.endsWith("/api/v1/auth/me"))).toHaveLength(1);
  });

  it("turns the shared error envelope into an ApiError", async () => {
    const { fetchImpl } = recorder(() =>
      jsonResponse(429, {
        error: { code: "RESOURCE_EXHAUSTED", message: "Too many requests", requestId: "req-9" },
      }),
    );

    const client = createApiClient({ baseUrl: "http://gateway.test", fetchImpl });

    try {
      await client.request("post", "/api/v1/auth/login", {
        body: { email: "a@b.co", password: "secret" },
      });
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      const apiError = error as ApiError;
      expect(apiError.status).toBe(429);
      expect(apiError.code).toBe("RESOURCE_EXHAUSTED");
      expect(apiError.requestId).toBe("req-9");
    }
  });

  it("substitutes path parameters and drops undefined query values", async () => {
    const { requests, fetchImpl } = recorder(() =>
      jsonResponse(200, { data: { verified: true }, meta: { requestId: "r" } }),
    );

    const client = createApiClient({ baseUrl: "http://gateway.test", fetchImpl });
    await client.request("get", "/api/v1/auth/verify-email/{token}", {
      params: { token: "a/b c" },
      query: { keep: "yes", skip: undefined },
    });

    expect(requests[0]?.url).toBe(
      "http://gateway.test/api/v1/auth/verify-email/a%2Fb%20c?keep=yes",
    );
  });

  it("re-reads the CSRF cookie once when the first token is rejected", async () => {
    let csrfReads = 0;
    const { fetchImpl } = recorder(
      (request) => {
        if (request.headers["x-csrf-token"] === "csrf-1") {
          return jsonResponse(403, { error: { code: "FORBIDDEN", message: "CSRF token invalid" } });
        }
        return jsonResponse(200, { data: { accepted: true }, meta: { requestId: "r" } });
      },
      {
        onCsrf: () => {
          csrfReads += 1;
          return csrfResponse(`csrf-${csrfReads}`);
        },
      },
    );

    const client = createApiClient({ baseUrl: "http://gateway.test", fetchImpl });
    const response = await client.request("post", "/api/v1/auth/password-reset/request", {
      body: { email: "a@b.co" },
    });

    expect(response.data.accepted).toBe(true);
    expect(csrfReads).toBe(2);
  });

  it("does not issue a refresh for successful requests", async () => {
    const refresh = vi.fn(async () => true);
    const { fetchImpl } = recorder(() =>
      jsonResponse(200, { data: { user: { id: "u1" } }, meta: { requestId: "r" } }),
    );

    const client = createApiClient({ baseUrl: "http://gateway.test", fetchImpl, refresh });
    await Promise.all([
      client.request("get", "/api/v1/auth/me"),
      client.request("get", "/api/v1/auth/me"),
    ]);

    expect(refresh).not.toHaveBeenCalled();
  });
});
