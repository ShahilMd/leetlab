import type { ResponseOf } from "./client";
import type { paths } from "./generated";

export {
  type ApiClient,
  type ApiClientOptions,
  ApiError,
  createApiClient,
  type ErrorEnvelope,
  type HttpMethod,
  isApiError,
  type RequestOptions,
  type ResponseOf,
} from "./client";
export type { components, paths } from "./generated";

/** The authenticated user shape published by `GET /api/v1/auth/me`. */
export type User = ResponseOf<"/api/v1/auth/me", "get">["data"]["user"];

export type SessionResponse = ResponseOf<"/api/v1/auth/me", "get">;
export type LoginResponse = ResponseOf<"/api/v1/auth/login", "post">;
export type RegisterResponse = ResponseOf<"/api/v1/auth/register", "post">;
export type VerifyResponse = ResponseOf<"/api/v1/auth/verify-email/{token}", "get">;
export type CsrfResponse = ResponseOf<"/api/v1/auth/csrf", "get">;

export type AuthPath = keyof paths;
