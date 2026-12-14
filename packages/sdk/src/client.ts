import type { ErrorCode } from "@leetlab/errors";
import type { paths } from "./generated";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

export interface ErrorEnvelope {
  error: {
    code: ErrorCode | (string & {});
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

/** Thrown for every non-2xx response so callers only handle one error type. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  readonly requestId: string | undefined;

  constructor(status: number, error: ErrorEnvelope["error"]) {
    super(error.message);
    this.name = "ApiError";
    this.status = status;
    this.code = error.code;
    this.details = error.details ?? null;
    this.requestId = error.requestId;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

type JsonBody<T> = T extends { content: { "application/json": infer B } } ? B : never;

/** Prefers 200, then 201/202 — the statuses the gateway uses for success. */
type SuccessBody<R> = R extends { 200: infer B }
  ? B
  : R extends { 201: infer B }
    ? B
    : R extends { 202: infer B }
      ? B
      : never;

type OkBody<P extends keyof paths, M extends HttpMethod> = paths[P][M] extends {
  responses: infer R;
}
  ? JsonBody<SuccessBody<R>>
  : never;

/** Contract-derived success body for an operation, e.g. `ResponseOf<"/api/v1/auth/me", "get">`. */
export type ResponseOf<P extends keyof paths, M extends HttpMethod> = OkBody<P, M>;

type RequestBody<P extends keyof paths, M extends HttpMethod> = paths[P][M] extends {
  requestBody: { content: { "application/json": infer B } };
}
  ? B
  : never;

type PathParams = Record<string, string | number>;

export interface RequestOptions<P extends keyof paths, M extends HttpMethod> {
  /** JSON body; only accepted for operations that declare one in the contract. */
  body?: RequestBody<P, M>;
  /** Route parameters substituted into `{name}` placeholders. */
  params?: PathParams;
  /** Query string values; omitted when undefined. */
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Internal: prevents refresh/retry recursion. */
  skipRefresh?: boolean;
  /** Internal: prevents repeated CSRF bootstrap attempts. */
  skipCsrfRetry?: boolean;
}

export interface ApiClientOptions {
  /** Origin of the gateway, e.g. `http://localhost:8080`. Defaults to same-origin. */
  baseUrl?: string;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Called once (single-flight) when a request returns 401; `true` means "retry". */
  refresh?: () => Promise<boolean>;
}

export interface ApiClient {
  request<P extends keyof paths, M extends HttpMethod>(
    method: M,
    path: P,
    options?: RequestOptions<P, M>,
  ): Promise<OkBody<P, M>>;
  /** Bootstraps the readable CSRF cookie on first state-changing call. */
  csrfToken(): Promise<string>;
  /** Drops the cached CSRF token so the next call re-reads the cookie. */
  resetCsrf(): void;
}

function buildUrl(
  baseUrl: string,
  path: string,
  params: PathParams | undefined,
  query: Record<string, string | number | boolean | undefined> | undefined,
): string {
  let resolved = path;
  for (const [name, value] of Object.entries(params ?? {})) {
    resolved = resolved.replace(`{${name}}`, encodeURIComponent(String(value)));
  }

  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined) search.set(name, String(value));
  }

  const suffix = search.toString();
  const origin = baseUrl.replace(/\/$/, "");
  return `${origin}${resolved}${suffix ? `?${suffix}` : ""}`;
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function toApiError(status: number, body: unknown): ApiError {
  const envelope = body as Partial<ErrorEnvelope> | null;
  if (envelope && typeof envelope === "object" && envelope.error) {
    return new ApiError(status, envelope.error);
  }
  return new ApiError(status, { code: "INTERNAL", message: `Request failed (${status})` });
}

/**
 * Thin typed client over the gateway OpenAPI contract.
 *
 * - always sends cookies (`credentials: "include"`)
 * - bootstraps and attaches the CSRF token for state-changing calls
 * - refreshes the session once on 401 (single-flight) and retries the call
 * - converts every failure into a single `ApiError`
 */
export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const baseUrl = options.baseUrl ?? "";
  const doFetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

  let csrfPromise: Promise<string> | null = null;
  let refreshPromise: Promise<boolean> | null = null;

  async function call<P extends keyof paths, M extends HttpMethod>(
    method: M,
    path: P,
    opts: RequestOptions<P, M>,
  ): Promise<OkBody<P, M>> {
    const headers: Record<string, string> = { accept: "application/json", ...opts.headers };
    let body: string | undefined;

    if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.body);
    }

    if (method !== "get") {
      headers["x-csrf-token"] = await csrf();
    }

    const response = await doFetch(buildUrl(baseUrl, path, opts.params, opts.query), {
      method,
      headers,
      body,
      credentials: "include",
      signal: opts.signal,
    });

    const parsed = await parseBody(response);
    if (response.ok) return parsed as OkBody<P, M>;

    const error = toApiError(response.status, parsed);

    if (error.status === 401 && !opts.skipRefresh && options.refresh) {
      const refreshed = await singleFlightRefresh();
      if (refreshed) {
        return call(method, path, { ...opts, skipRefresh: true });
      }
    }

    if (error.status === 403 && method !== "get" && !opts.skipCsrfRetry) {
      // The CSRF cookie was rotated or missing: re-read it once, then give up.
      csrfPromise = null;
      return call(method, path, { ...opts, skipCsrfRetry: true });
    }

    throw error;
  }

  function csrf(): Promise<string> {
    csrfPromise ??= call("get", "/api/v1/auth/csrf", { skipRefresh: true, skipCsrfRetry: true })
      .then((response) => response.data.token)
      .catch((error: unknown) => {
        csrfPromise = null;
        throw error;
      });
    return csrfPromise;
  }

  function singleFlightRefresh(): Promise<boolean> {
    refreshPromise ??= (async () => {
      try {
        await call("post", "/api/v1/auth/refresh", { skipRefresh: true, skipCsrfRetry: true });
        return true;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  return {
    request: (method, path, requestOptions) => call(method, path, requestOptions ?? {}),
    csrfToken: csrf,
    resetCsrf: () => {
      csrfPromise = null;
    },
  };
}
