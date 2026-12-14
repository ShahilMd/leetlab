import {
  Prisma,
  type PrismaClient,
  type Session as PrismaSession,
  type User as PrismaUser,
} from "@prisma/client";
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

function toUser(user: PrismaUser): UserRecord {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    passwordHash: user.passwordHash,
    role: user.role === "ADMIN" ? "ADMIN" : "USER",
    isVerified: user.isVerified,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function toSession(session: PrismaSession): SessionRecord {
  return {
    id: session.id,
    userId: session.userId,
    refreshTokenHash: session.refreshTokenHash,
    familyId: session.familyId,
    userAgent: session.userAgent,
    ipHash: session.ipHash,
    expiresAt: session.expiresAt,
    revokedAt: session.revokedAt,
    lastUsedAt: session.lastUsedAt,
    replacedBySessionId: session.replacedBySessionId,
    createdAt: session.createdAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export class PrismaIdentityRepository implements IdentityRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    try {
      const user = await this.prisma.user.create({
        data: {
          email: input.email,
          name: input.name,
          passwordHash: input.passwordHash,
        },
      });
      return toUser(user);
    } catch (error) {
      if (isUniqueViolation(error)) throw new DuplicateEmailError();
      throw error;
    }
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    return user ? toUser(user) : null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return user ? toUser(user) : null;
  }

  async markUserVerified(userId: string, now: Date): Promise<UserRecord> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { isVerified: true, updatedAt: now },
    });
    return toUser(user);
  }

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
  }

  async createVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.prisma.verificationToken.create({ data: input });
  }

  async consumeVerificationToken(tokenHash: string, now: Date): Promise<{ userId: string } | null> {
    const record = await this.prisma.verificationToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt <= now) return null;

    const claimed = await this.prisma.verificationToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: now },
    });

    return claimed.count === 1 ? { userId: record.userId } : null;
  }

  async invalidateVerificationTokens(userId: string, now: Date): Promise<void> {
    await this.prisma.verificationToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: now },
    });
  }

  async createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.prisma.passwordResetToken.create({ data: input });
  }

  async consumePasswordResetToken(
    tokenHash: string,
    now: Date,
  ): Promise<{ userId: string } | null> {
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt <= now) return null;

    const claimed = await this.prisma.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: now },
    });

    return claimed.count === 1 ? { userId: record.userId } : null;
  }

  async invalidatePasswordResetTokens(userId: string, now: Date): Promise<void> {
    await this.prisma.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: now },
    });
  }

  async createSession(input: CreateSessionInput): Promise<SessionRecord> {
    const session = await this.prisma.session.create({ data: input });
    return toSession(session);
  }

  async findSessionByHash(refreshTokenHash: string): Promise<SessionRecord | null> {
    const session = await this.prisma.session.findUnique({ where: { refreshTokenHash } });
    return session ? toSession(session) : null;
  }

  async rotateSession(
    session: SessionRecord,
    input: RotateSessionInput,
  ): Promise<RotateSessionResult> {
    return this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.session.updateMany({
        where: {
          id: session.id,
          revokedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { revokedAt: input.now, lastUsedAt: input.now },
      });

      if (claimed.count === 0) {
        const current = await transaction.session.findUnique({ where: { id: session.id } });
        if (!current) return { status: "reused" };
        if (current.revokedAt) return { status: "reused" };
        if (current.expiresAt <= input.now) return { status: "expired" };
        return { status: "reused" };
      }

      const next = await transaction.session.create({
        data: {
          userId: session.userId,
          refreshTokenHash: input.refreshTokenHash,
          familyId: session.familyId,
          userAgent: input.userAgent,
          ipHash: input.ipHash,
          expiresAt: input.expiresAt,
        },
      });

      await transaction.session.update({
        where: { id: session.id },
        data: { replacedBySessionId: next.id },
      });

      return { status: "rotated", session: toSession(next) };
    });
  }

  async revokeSession(sessionId: string, now: Date): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: now, lastUsedAt: now },
    });
  }

  async revokeFamily(familyId: string, now: Date): Promise<void> {
    await this.prisma.session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  async revokeAllSessions(userId: string, now: Date): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  async touchSession(sessionId: string, now: Date): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { lastUsedAt: now },
    });
  }

  async createAuditLog(input: AuditLogInput): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorId: input.actorId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
      },
    });
  }
}
