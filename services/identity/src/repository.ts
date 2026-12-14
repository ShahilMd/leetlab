export type Role = "USER" | "ADMIN";

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: Role;
  isVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export class DuplicateEmailError extends Error {
  constructor() {
    super("Email is already registered");
    this.name = "DuplicateEmailError";
  }
}

export interface SessionRecord {
  id: string;
  userId: string;
  refreshTokenHash: string;
  familyId: string;
  userAgent: string;
  ipHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  replacedBySessionId: string | null;
  createdAt: Date;
}

export interface CreateUserInput {
  email: string;
  name: string;
  passwordHash: string;
}

export interface CreateSessionInput {
  userId: string;
  refreshTokenHash: string;
  familyId: string;
  userAgent: string;
  ipHash: string;
  expiresAt: Date;
}

export interface RotateSessionInput {
  refreshTokenHash: string;
  userAgent: string;
  ipHash: string;
  expiresAt: Date;
  now: Date;
}

export interface AuditLogInput {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata?: Record<string, unknown>;
}

export type RotateSessionResult =
  | { status: "rotated"; session: SessionRecord }
  | { status: "reused" }
  | { status: "expired" };

/**
 * Identity persistence boundary. The service never imports Prisma types, which
 * keeps auth rules unit-testable against an in-memory implementation.
 */
export interface IdentityRepository {
  createUser(input: CreateUserInput): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;
  markUserVerified(userId: string, now: Date): Promise<UserRecord>;
  updatePassword(userId: string, passwordHash: string): Promise<void>;

  createVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void>;
  consumeVerificationToken(tokenHash: string, now: Date): Promise<{ userId: string } | null>;
  invalidateVerificationTokens(userId: string, now: Date): Promise<void>;

  createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void>;
  consumePasswordResetToken(tokenHash: string, now: Date): Promise<{ userId: string } | null>;
  invalidatePasswordResetTokens(userId: string, now: Date): Promise<void>;

  createSession(input: CreateSessionInput): Promise<SessionRecord>;
  findSessionByHash(refreshTokenHash: string): Promise<SessionRecord | null>;
  rotateSession(session: SessionRecord, input: RotateSessionInput): Promise<RotateSessionResult>;
  revokeSession(sessionId: string, now: Date): Promise<void>;
  revokeFamily(familyId: string, now: Date): Promise<void>;
  revokeAllSessions(userId: string, now: Date): Promise<void>;
  touchSession(sessionId: string, now: Date): Promise<void>;

  createAuditLog(input: AuditLogInput): Promise<void>;
}
