import { createHmac } from "node:crypto";
import {
  accessCookieOptions,
  cookieNames,
  csrfCookieOptions,
  generateCsrfToken,
  refreshCookieOptions,
} from "@leetlab/auth";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { GatewayConfig } from "./config";

export interface TokenCookiePayload {
  accessToken: string;
  refreshToken: string;
}

export function success<T>(data: T, requestId: string): { data: T; meta: { requestId: string } } {
  return { data, meta: { requestId } };
}

/**
 * Raw IPs are personal data. Only a keyed hash reaches the identity database.
 */
export function hashIp(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(ip).digest("hex");
}

export function setAuthCookies(
  reply: FastifyReply,
  tokens: TokenCookiePayload,
  config: GatewayConfig,
): void {
  const names = cookieNames(config.cookieSecure);
  reply.setCookie(
    names.access,
    tokens.accessToken,
    accessCookieOptions(config.cookieSecure, config.accessTtlSeconds),
  );
  reply.setCookie(
    names.refresh,
    tokens.refreshToken,
    refreshCookieOptions(config.cookieSecure, config.refreshTtlSeconds),
  );
}

export function clearAuthCookies(reply: FastifyReply, config: GatewayConfig): void {
  const names = cookieNames(config.cookieSecure);
  reply.clearCookie(names.access, { path: "/", secure: config.cookieSecure, sameSite: "lax" });
  reply.clearCookie(names.refresh, { path: "/", secure: config.cookieSecure, sameSite: "lax" });
}

export function setCsrfCookie(reply: FastifyReply, config: GatewayConfig): string {
  const names = cookieNames(config.cookieSecure);
  const token = generateCsrfToken();
  reply.setCookie(
    names.csrf,
    token,
    csrfCookieOptions(config.cookieSecure, config.refreshTtlSeconds),
  );
  return token;
}

export function clearCsrfCookie(reply: FastifyReply, config: GatewayConfig): void {
  const names = cookieNames(config.cookieSecure);
  reply.clearCookie(names.csrf, { path: "/", secure: config.cookieSecure, sameSite: "lax" });
}

export function getRefreshToken(
  request: FastifyRequest,
  config: GatewayConfig,
): string | undefined {
  const names = cookieNames(config.cookieSecure);
  return request.cookies[names.refresh];
}

export function getUserAgent(request: FastifyRequest): string {
  return (request.headers["user-agent"] ?? "").slice(0, 512);
}
