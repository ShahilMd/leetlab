import type { PatternLearningState } from "@leetlab/contracts";
import type { Prisma } from "../../node_modules/.prisma/practice-client/index.js";

export function lockLearner(tx: Prisma.TransactionClient, userId: string) {
  return tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${userId}, 314159))`;
}

export function summarizeLearning(row: { completedAt: Date | null } | null): PatternLearningState {
  if (!row) return { status: "NOT_STARTED" };
  if (!row.completedAt) return { status: "IN_PROGRESS" };
  return { status: "MASTERED", completedAt: row.completedAt.toISOString() };
}

export async function completePatternLoops(
  tx: Prisma.TransactionClient,
  userId: string,
  patternIds: string[],
) {
  if (patternIds.length === 0) return;
  const completedAt = new Date();
  await tx.patternLearning.updateMany({
    where: {
      userId,
      patternId: { in: patternIds },
      completedAt: null,
      viewedAt: { gte: new Date(completedAt.getTime() - 7 * 24 * 60 * 60 * 1000) },
    },
    data: { completedAt },
  });
}
