import { randomUUID } from "node:crypto";
import {
  type AccessTokenConfig,
  generateOpaqueToken,
  hashToken,
  signAccessToken,
} from "@leetlab/auth";
import {
  loginSchema,
  type PublicUser,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  type Role,
  refreshTokenSchema,
  registerSchema,
  SUBJECTS,
  verifyEmailSchema,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { Logger } from "@leetlab/observability";
import type { z } from "zod";
import type { PlatformEventPublisher } from "./events";
import { getDummyPasswordHash, hashPassword, verifyPassword } from "./password";
import {
  DuplicateEmailError,
  type IdentityRepository,
  type SessionRecord,
  type UserRecord,
} from "./repository";

export interface IdentityServiceOptions {
  repository: IdentityRepository;
  publisher: PlatformEventPublisher;
  jwt: AccessTokenConfig;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
  verificationTtlSeconds: number;
  resetTtlSeconds: number;
  exposeDevTokens: boolean;
  logger?: Logger;
}

export interface RegisterResult {
  userId: string;
  verificationRequired: boolean;
  debugVerificationToken?: string;
}

export interface VerifyEmailResult {
  userId: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
}

export interface LoginResult extends TokenPair {
  userId: string;
  user: PublicUser;
}

export interface RefreshResult extends TokenPair {
  userId: string;
}

export interface PasswordResetRequestResult {
  accepted: boolean;
  debugResetToken?: string;
}

function zodDetails(error: z.ZodError): string[] {
  return error.issues.map((issue) => issue.message);
}

function parseOrThrow<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError({
      code: "INVALID_ARGUMENT",
      message: "Invalid request",
      details: zodDetails(result.error),
    });
  }
  return result.data;
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isVerified: user.isVerified,
    createdAt: user.createdAt.toISOString(),
  };
}

function normalizeUserAgent(userAgent: string | undefined): string {
  return (userAgent ?? "").slice(0, 512);
}

function normalizeIpHash(ipHash: string | undefined): string {
  return (ipHash ?? "").slice(0, 128);
}

/**
 * All identity rules live here. Transport adapters (gRPC today, anything later)
 * only validate shape and map errors; they never touch persistence or tokens.
 */
export class IdentityService {
  constructor(private readonly options: IdentityServiceOptions) {}

  async register(raw: unknown): Promise<RegisterResult> {
    const input = parseOrThrow(registerSchema, raw);

    const existing = await this.options.repository.findUserByEmail(input.email);
    if (existing) {
      throw new AppError({
        code: "CONFLICT",
        message: "Email is already registered",
      });
    }

    const passwordHash = await hashPassword(input.password);

    let user: UserRecord;
    try {
      user = await this.options.repository.createUser({
        email: input.email,
        name: input.name,
        passwordHash,
      });
    } catch (error) {
      if (error instanceof DuplicateEmailError) {
        throw new AppError({ code: "CONFLICT", message: "Email is already registered" });
      }
      throw error;
    }

    const verificationToken = generateOpaqueToken();
    const now = new Date();
    await this.options.repository.createVerificationToken({
      userId: user.id,
      tokenHash: hashToken(verificationToken),
      expiresAt: new Date(now.getTime() + this.options.verificationTtlSeconds * 1000),
    });

    await this.publishSafely(SUBJECTS.identityUserRegistered, {
      userId: user.id,
      email: user.email,
      name: user.name,
    });
    await this.publishEmailSafely({
      template: "verify-email",
      to: user.email,
      userId: user.id,
      vars: { name: user.name, token: verificationToken },
    });
    await this.audit(user.id, "identity.user.registered", "user", user.id);

    return {
      userId: user.id,
      verificationRequired: true,
      debugVerificationToken: this.options.exposeDevTokens ? verificationToken : undefined,
    };
  }

  async verifyEmail(raw: unknown): Promise<VerifyEmailResult> {
    const input = parseOrThrow(verifyEmailSchema, raw);
    const now = new Date();

    const consumed = await this.options.repository.consumeVerificationToken(
      hashToken(input.token),
      now,
    );
    if (!consumed) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "Invalid or expired verification token",
      });
    }

    const user = await this.options.repository.markUserVerified(consumed.userId, now);
    await this.options.repository.invalidateVerificationTokens(user.id, now);
    await this.publishSafely(SUBJECTS.identityUserVerified, { userId: user.id });
    await this.audit(user.id, "identity.user.verified", "user", user.id);

    return { userId: user.id };
  }

  async login(raw: unknown, userAgent?: string, ipHash?: string): Promise<LoginResult> {
    const input = parseOrThrow(loginSchema, raw);
    const now = new Date();

    const user = await this.options.repository.findUserByEmail(input.email);
    if (!user) {
      // Burn equivalent Argon2 work so account existence is not observable.
      await verifyPassword(await getDummyPasswordHash(), input.password);
      throw new AppError({ code: "UNAUTHORIZED", message: "Invalid email or password" });
    }

    const passwordValid = await verifyPassword(user.passwordHash, input.password);
    if (!passwordValid) {
      await this.audit(user.id, "identity.user.login_failed", "user", user.id);
      throw new AppError({ code: "UNAUTHORIZED", message: "Invalid email or password" });
    }

    if (!user.isVerified) {
      throw new AppError({
        code: "FORBIDDEN",
        message: "Verify your email address before signing in",
      });
    }

    const tokens = await this.issueNewSession(
      user,
      randomUUID(),
      normalizeUserAgent(userAgent),
      normalizeIpHash(ipHash),
      now,
    );
    await this.audit(user.id, "identity.user.login", "session", null);

    return {
      userId: user.id,
      user: toPublicUser(user),
      ...tokens,
    };
  }

  async refresh(raw: unknown, userAgent?: string, ipHash?: string): Promise<RefreshResult> {
    const token = parseOrThrow(refreshTokenSchema, raw);
    const now = new Date();
    const session = await this.options.repository.findSessionByHash(hashToken(token));

    if (!session) {
      throw new AppError({ code: "UNAUTHORIZED", message: "Invalid refresh token" });
    }

    if (session.revokedAt) {
      await this.options.repository.revokeFamily(session.familyId, now);
      await this.audit(
        session.userId,
        "identity.session.reuse_detected",
        "session_family",
        session.familyId,
      );
      throw new AppError({
        code: "UNAUTHORIZED",
        message: "Refresh token reuse detected; all sessions in this family were revoked",
      });
    }

    if (session.expiresAt <= now) {
      await this.options.repository.revokeSession(session.id, now);
      throw new AppError({ code: "UNAUTHORIZED", message: "Refresh token expired" });
    }

    const user = await this.options.repository.findUserById(session.userId);
    if (!user?.isVerified) {
      await this.options.repository.revokeFamily(session.familyId, now);
      throw new AppError({ code: "UNAUTHORIZED", message: "Session is no longer valid" });
    }

    const nextRefreshToken = generateOpaqueToken();
    const nextRefreshExpiresAt = this.refreshExpiry(now);
    const rotated = await this.options.repository.rotateSession(session, {
      refreshTokenHash: hashToken(nextRefreshToken),
      userAgent: normalizeUserAgent(userAgent),
      ipHash: normalizeIpHash(ipHash),
      expiresAt: nextRefreshExpiresAt,
      now,
    });

    if (rotated.status === "reused") {
      await this.options.repository.revokeFamily(session.familyId, now);
      await this.audit(
        session.userId,
        "identity.session.reuse_detected",
        "session_family",
        session.familyId,
      );
      throw new AppError({
        code: "UNAUTHORIZED",
        message: "Refresh token reuse detected; all sessions in this family were revoked",
      });
    }

    if (rotated.status === "expired") {
      throw new AppError({ code: "UNAUTHORIZED", message: "Refresh token expired" });
    }

    const access = await this.issueAccessToken(user);

    return {
      userId: user.id,
      accessToken: access.token,
      accessExpiresAt: access.expiresAt,
      refreshToken: nextRefreshToken,
      refreshExpiresAt: nextRefreshExpiresAt,
    };
  }

  async logout(rawRefreshToken: string): Promise<void> {
    const now = new Date();
    const session = await this.options.repository.findSessionByHash(hashToken(rawRefreshToken));
    if (session && !session.revokedAt) {
      await this.options.repository.revokeSession(session.id, now);
    }
  }

  async getUser(userId: string): Promise<PublicUser> {
    const user = await this.options.repository.findUserById(userId);
    if (!user) {
      throw new AppError({ code: "NOT_FOUND", message: "User not found" });
    }
    return toPublicUser(user);
  }

  async requestPasswordReset(raw: unknown): Promise<PasswordResetRequestResult> {
    const input = parseOrThrow(passwordResetRequestSchema, raw);
    const user = await this.options.repository.findUserByEmail(input.email);

    // Always report acceptance; whether an account exists is not disclosed.
    if (!user) {
      return { accepted: true };
    }

    const now = new Date();
    await this.options.repository.invalidatePasswordResetTokens(user.id, now);
    const token = generateOpaqueToken();
    await this.options.repository.createPasswordResetToken({
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + this.options.resetTtlSeconds * 1000),
    });

    await this.publishSafely(SUBJECTS.identityPasswordResetRequested, {
      userId: user.id,
      email: user.email,
    });
    await this.publishEmailSafely({
      template: "password-reset",
      to: user.email,
      userId: user.id,
      vars: { name: user.name, token },
    });
    await this.audit(user.id, "identity.password.reset_requested", "user", user.id);

    return {
      accepted: true,
      debugResetToken: this.options.exposeDevTokens ? token : undefined,
    };
  }

  async confirmPasswordReset(raw: unknown): Promise<void> {
    const input = parseOrThrow(passwordResetConfirmSchema, raw);
    const now = new Date();

    const consumed = await this.options.repository.consumePasswordResetToken(
      hashToken(input.token),
      now,
    );
    if (!consumed) {
      throw new AppError({
        code: "INVALID_ARGUMENT",
        message: "Invalid or expired password reset token",
      });
    }

    const passwordHash = await hashPassword(input.password);
    await this.options.repository.updatePassword(consumed.userId, passwordHash);
    await this.options.repository.revokeAllSessions(consumed.userId, now);
    await this.options.repository.invalidatePasswordResetTokens(consumed.userId, now);
    await this.audit(consumed.userId, "identity.password.reset_completed", "user", consumed.userId);
  }

  private refreshExpiry(now: Date): Date {
    return new Date(now.getTime() + this.options.refreshTtlSeconds * 1000);
  }

  private async issueAccessToken(user: UserRecord): Promise<{ token: string; expiresAt: Date }> {
    return signAccessToken(
      {
        userId: user.id,
        email: user.email,
        role: user.role as Role,
        ttlSeconds: this.options.accessTtlSeconds,
      },
      this.options.jwt,
    );
  }

  private async issueNewSession(
    user: UserRecord,
    familyId: string,
    userAgent: string,
    ipHash: string,
    now: Date,
  ): Promise<TokenPair> {
    const refreshToken = generateOpaqueToken();
    const refreshExpiresAt = this.refreshExpiry(now);

    const session: SessionRecord = await this.options.repository.createSession({
      userId: user.id,
      refreshTokenHash: hashToken(refreshToken),
      familyId,
      userAgent,
      ipHash,
      expiresAt: refreshExpiresAt,
    });

    await this.options.repository.touchSession(session.id, now);
    const access = await this.issueAccessToken(user);

    return {
      accessToken: access.token,
      refreshToken,
      accessExpiresAt: access.expiresAt,
      refreshExpiresAt,
    };
  }

  private async publishSafely(
    subject: (typeof SUBJECTS)[keyof typeof SUBJECTS],
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.options.publisher.publish(subject, payload);
    } catch (error) {
      this.options.logger?.error({ err: error, subject }, "failed to publish domain event");
    }
  }

  private async publishEmailSafely(
    request: Parameters<PlatformEventPublisher["publishEmail"]>[0],
  ): Promise<void> {
    try {
      await this.options.publisher.publishEmail(request);
    } catch (error) {
      this.options.logger?.error(
        { err: error, template: request.template },
        "failed to publish email",
      );
    }
  }

  private async audit(
    actorId: string | null,
    action: string,
    targetType: string,
    targetId: string | null,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.options.repository.createAuditLog({
        actorId,
        action,
        targetType,
        targetId,
        metadata,
      });
    } catch (error) {
      this.options.logger?.error({ err: error, action }, "failed to write audit log");
    }
  }
}
