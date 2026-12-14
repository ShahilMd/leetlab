import { randomUUID } from "node:crypto";
import {
  type AuditLogInput,
  type CreateSessionInput,
  type CreateUserInput,
  DuplicateEmailError,
  type IdentityRepository,
  type RotateSessionInput,
  type RotateSessionResult,
  type SessionRecord,
  type UserRecord,
} from "../repository";

interface TokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

interface AuditRecord extends AuditLogInput {
  id: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

/**
 * In-memory identity store used by unit and transport-level integration tests.
 * It implements the same atomic rotation / reuse semantics as Prisma.
 */
export class MemoryIdentityRepository implements IdentityRepository {
  readonly users = new Map<string, UserRecord>();
  readonly sessions = new Map<string, SessionRecord>();
  readonly verificationTokens = new Map<string, TokenRecord>();
  readonly passwordResetTokens = new Map<string, TokenRecord>();
  readonly auditLogs: AuditRecord[] = [];

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const existing = await this.findUserByEmail(input.email);
    if (existing) {
      throw new DuplicateEmailError();
    }

    const now = new Date();
    const user: UserRecord = {
      id: randomUUID(),
      email: input.email,
      name: input.name,
      passwordHash: input.passwordHash,
      role: "USER",
      isVerified: false,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    return structuredClone(user);
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    for (const user of this.users.values()) {
      if (user.email === email) return structuredClone(user);
    }
    return null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const user = this.users.get(id);
    return user ? structuredClone(user) : null;
  }

  async markUserVerified(userId: string, now: Date): Promise<UserRecord> {
    const user = this.users.get(userId);
    if (!user) throw new Error("user not found");
    user.isVerified = true;
    user.updatedAt = now;
    return structuredClone(user);
  }

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    const user = this.users.get(userId);
    if (!user) throw new Error("user not found");
    user.passwordHash = passwordHash;
    user.updatedAt = new Date();
  }

  async createVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    const record: TokenRecord = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      usedAt: null,
      createdAt: new Date(),
    };
    this.verificationTokens.set(record.tokenHash, record);
  }

  async consumeVerificationToken(tokenHash: string, now: Date): Promise<{ userId: string } | null> {
    const record = this.verificationTokens.get(tokenHash);
    if (!record || record.usedAt || record.expiresAt <= now) return null;
    record.usedAt = now;
    return { userId: record.userId };
  }

  async invalidateVerificationTokens(userId: string, now: Date): Promise<void> {
    for (const record of this.verificationTokens.values()) {
      if (record.userId === userId && !record.usedAt) record.usedAt = now;
    }
  }

  async createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    const record: TokenRecord = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      usedAt: null,
      createdAt: new Date(),
    };
    this.passwordResetTokens.set(record.tokenHash, record);
  }

  async consumePasswordResetToken(
    tokenHash: string,
    now: Date,
  ): Promise<{ userId: string } | null> {
    const record = this.passwordResetTokens.get(tokenHash);
    if (!record || record.usedAt || record.expiresAt <= now) return null;
    record.usedAt = now;
    return { userId: record.userId };
  }

  async invalidatePasswordResetTokens(userId: string, now: Date): Promise<void> {
    for (const record of this.passwordResetTokens.values()) {
      if (record.userId === userId && !record.usedAt) record.usedAt = now;
    }
  }

  async createSession(input: CreateSessionInput): Promise<SessionRecord> {
    const session: SessionRecord = {
      id: randomUUID(),
      userId: input.userId,
      refreshTokenHash: input.refreshTokenHash,
      familyId: input.familyId,
      userAgent: input.userAgent,
      ipHash: input.ipHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      lastUsedAt: null,
      replacedBySessionId: null,
      createdAt: new Date(),
    };
    this.sessions.set(session.id, session);
    return structuredClone(session);
  }

  async findSessionByHash(refreshTokenHash: string): Promise<SessionRecord | null> {
    for (const session of this.sessions.values()) {
      if (session.refreshTokenHash === refreshTokenHash) return structuredClone(session);
    }
    return null;
  }

  async rotateSession(
    session: SessionRecord,
    input: RotateSessionInput,
  ): Promise<RotateSessionResult> {
    const stored = this.sessions.get(session.id);
    if (!stored) return { status: "reused" };
    if (stored.revokedAt) return { status: "reused" };
    if (stored.expiresAt <= input.now) return { status: "expired" };

    const next: SessionRecord = {
      id: randomUUID(),
      userId: stored.userId,
      refreshTokenHash: input.refreshTokenHash,
      familyId: stored.familyId,
      userAgent: input.userAgent,
      ipHash: input.ipHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      lastUsedAt: null,
      replacedBySessionId: null,
      createdAt: input.now,
    };

    stored.revokedAt = input.now;
    stored.lastUsedAt = input.now;
    stored.replacedBySessionId = next.id;
    this.sessions.set(next.id, next);

    return { status: "rotated", session: structuredClone(next) };
  }

  async revokeSession(sessionId: string, now: Date): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session && !session.revokedAt) session.revokedAt = now;
  }

  async revokeFamily(familyId: string, now: Date): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.familyId === familyId && !session.revokedAt) session.revokedAt = now;
    }
  }

  async revokeAllSessions(userId: string, now: Date): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.userId === userId && !session.revokedAt) session.revokedAt = now;
    }
  }

  async touchSession(sessionId: string, now: Date): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session) session.lastUsedAt = now;
  }

  async createAuditLog(input: AuditLogInput): Promise<void> {
    this.auditLogs.push({
      ...input,
      metadata: input.metadata ?? {},
      id: randomUUID(),
      createdAt: new Date(),
    });
  }
}
