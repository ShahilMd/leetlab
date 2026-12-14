import { executionResultSchema, type SubmissionView } from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../node_modules/.prisma/practice-client/index.js";
import type { ExecutionOutbox, SubmissionRepository } from "../repository";

import { lockLearner, summarizeLearning } from "./pattern-learning";

const summary = {
  id: true,
  problemId: true,
  language: true,
  status: true,
  kind: true,
  verdict: true,
  results: true,
  createdAt: true,
} satisfies Prisma.SubmissionSelect;
type Row = Prisma.SubmissionGetPayload<{ select: typeof summary }>;

function toView(row: Row): SubmissionView {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    verdict: row.verdict ?? undefined,
    results: z.array(executionResultSchema).parse(row.results),
  };
}

export function createSubmissionRepository(db: PrismaClient): SubmissionRepository {
  return {
    async create(userId, input, requestHash) {
      return db.$transaction(async (tx) => {
        // Serialize admission per user across workers so retries and quotas see committed writes.
        await lockLearner(tx, userId);
        const previous = await tx.submission.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } },
          select: { ...summary, requestHash: true },
        });
        if (previous) {
          if (previous.requestHash !== requestHash) {
            throw new AppError({
              code: "CONFLICT",
              message: "Idempotency key is already used for another request",
            });
          }
          const { requestHash: _, ...row } = previous;
          return toView(row);
        }

        const active = await tx.submission.count({
          where: { userId, status: { in: ["QUEUED", "RUNNING"] } },
        });
        const recent = await tx.submission.count({
          where: { userId, kind: input.kind, createdAt: { gt: new Date(Date.now() - 60_000) } },
        });
        if (active >= 3 || recent >= (input.kind === "RUN" ? 10 : 5)) {
          throw new AppError({ code: "RESOURCE_EXHAUSTED", message: "Submission quota reached" });
        }
        const row = await tx.submission.create({
          data: { ...input, userId, requestHash, outbox: { create: {} } },
          select: summary,
        });
        return toView(row);
      });
    },

    countPatternLoops: (userId) =>
      db.patternLearning.count({ where: { userId, completedAt: { not: null } } }),
    async recordPatternView(userId, patternId) {
      return db.$transaction(async (tx) => {
        await lockLearner(tx, userId);
        const viewedAt = new Date();
        const row = await tx.patternLearning.upsert({
          where: { userId_patternId: { userId, patternId } },
          create: { userId, patternId, viewedAt },
          update: { viewedAt },
        });
        return summarizeLearning(row);
      });
    },
    async getPatternLearning(userId, patternId) {
      return summarizeLearning(
        await db.patternLearning.findUnique({
          where: { userId_patternId: { userId, patternId } },
        }),
      );
    },

    countSolved: (userId) => db.solvedProblem.count({ where: { userId } }),

    async get(userId, id) {
      const row = await db.submission.findUnique({ where: { id, userId }, select: summary });
      return row ? toView(row) : null;
    },

    async history(userId, problemId, cursor, limit) {
      const scope = { userId, problemId };
      const anchor =
        cursor &&
        (await db.submission.findUnique({
          where: { ...scope, id: cursor },
          select: { id: true, createdAt: true },
        }));
      if (cursor && !anchor)
        throw new AppError({ code: "INVALID_ARGUMENT", message: "Invalid history cursor" });
      const rows = await db.submission.findMany({
        where: {
          ...scope,
          OR: anchor
            ? [
                { createdAt: { lt: anchor.createdAt } },
                { createdAt: anchor.createdAt, id: { lt: anchor.id } },
              ]
            : undefined,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: summary,
        take: limit + 1,
      });
      return {
        submissions: rows.slice(0, limit).map(toView),
        nextCursor: rows.length > limit ? (rows[limit - 1]?.id ?? "") : "",
      };
    },
  };
}

export function createExecutionOutbox(db: PrismaClient): ExecutionOutbox {
  return {
    pending: () =>
      db.executionOutbox.findMany({
        where: { deliveredAt: null },
        orderBy: [{ createdAt: "asc" }, { submissionId: "asc" }],
        take: 25,
        select: { submissionId: true },
      }),
    async markDelivered(submissionId) {
      await db.executionOutbox.updateMany({
        where: { submissionId, deliveredAt: null },
        data: { deliveredAt: new Date() },
      });
    },
  };
}
