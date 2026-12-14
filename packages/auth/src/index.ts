import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Role } from "@leetlab/contracts";
import { jwtVerify, SignJWT } from "jose";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export const JWT_ALGORITHM = "HS256";
export const DEFAULT_JWT_ISSUER = "leetlab";
export const DEFAULT_JWT_AUDIENCE = "leetlab-web";

export interface AccessTokenConfig {
  secret: string;
  issuer: string;
  audience: string;
}

export interface AccessTokenClaims {
  sub: string;
  role: Role;
  email: string;
  issuer: string;
  audience: string;
  issuedAt: number;
  expiresAt: number;
  jwtId: string;
}

export interface SignAccessTokenInput {
  userId: string;
  email: string;
  role: Role;
  ttlSeconds?: number;
}

function secretKey(secret: string): Uint8Array {
  if (secret.length < 32) {
    throw new Error("AUTH_JWT_SECRET must be at least 32 characters");
  }
  return new TextEncoder().encode(secret);
}

export async function signAccessToken(
  input: SignAccessTokenInput,
  config: AccessTokenConfig,
): Promise<{ token: string; expiresAt: Date }> {
  const ttlSeconds = input.ttlSeconds ?? ACCESS_TOKEN_TTL_SECONDS;
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + ttlSeconds;

  const token = await new SignJWT({ role: input.role, email: input.email })
    .setProtectedHeader({ alg: JWT_ALGORITHM, typ: "JWT" })
    .setSubject(input.userId)
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setIssuedAt(now)
    .setExpirationTime(expiresAt)
    .setJti(randomUUID())
    .sign(secretKey(config.secret));

  return { token, expiresAt: new Date(expiresAt * 1000) };
}

export async function verifyAccessToken(
  token: string,
  config: AccessTokenConfig,
): Promise<AccessTokenClaims> {
  const { payload } = await jwtVerify(token, secretKey(config.secret), {
    issuer: config.issuer,
    audience: config.audience,
    algorithms: [JWT_ALGORITHM],
  });

  const role = payload.role;
  if (role !== "USER" && role !== "ADMIN") {
    throw new Error("Access token is missing a valid role");
  }

  if (
    typeof payload.sub !== "string" ||
    typeof payload.email !== "string" ||
    typeof payload.iat !== "number" ||
    typeof payload.exp !== "number" ||
    typeof payload.jti !== "string"
  ) {
    throw new Error("Access token is missing required claims");
  }

  return {
    sub: payload.sub,
    role,
    email: payload.email,
    issuer: payload.iss ?? config.issuer,
    audience: typeof payload.aud === "string" ? payload.aud : config.audience,
    issuedAt: payload.iat,
    expiresAt: payload.exp,
    jwtId: payload.jti,
  };
}

/** Opaque, high-entropy value for refresh / verification / reset tokens. */
export function generateOpaqueToken(byteLength = 32): string {
  return randomBytes(byteLength).toString("base64url");
}

/** Only the hash is persisted. A leaked database cannot mint sessions. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return timingSafeEqual(leftBuffer, rightBuffer);
}

export function generateCsrfToken(): string {
  return generateOpaqueToken(32);
}

export function verifyCsrfToken(
  cookieToken: string | undefined,
  headerToken: string | undefined,
): boolean {
  if (!cookieToken || !headerToken) {
    return false;
  }
  return safeEqual(cookieToken, headerToken);
}

export interface CookieNames {
  access: string;
  refresh: string;
  csrf: string;
}

/**
 * `__Host-` cookies are unforgeable by subdomains, but browsers require Secure.
 * Local development over plain HTTP therefore uses unprefixed names.
 */
export function cookieNames(secure: boolean): CookieNames {
  const prefix = secure ? "__Host-" : "";
  return {
    access: `${prefix}ll_at`,
    refresh: `${prefix}ll_rt`,
    csrf: `${prefix}ll_csrf`,
  };
}

export interface CookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax" | "strict" | "none";
  path: string;
  maxAge: number;
}

export function accessCookieOptions(secure: boolean, ttlSeconds: number): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: ttlSeconds,
  };
}

export function refreshCookieOptions(secure: boolean, ttlSeconds: number): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: ttlSeconds,
  };
}

export function csrfCookieOptions(secure: boolean, ttlSeconds: number): CookieOptions {
  return {
    httpOnly: false,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: ttlSeconds,
  };
}

export function isSecureCookie(nodeEnv: string, override?: boolean): boolean {
  return override ?? nodeEnv === "production";
}
