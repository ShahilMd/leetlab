import { Prisma, type PrismaClient } from "../../node_modules/.prisma/catalog-client/index.js";
import type { CatalogExecutionRepository } from "../execution-rpc";

export function createCatalogExecutionRepository(db: PrismaClient): CatalogExecutionRepository {
  return {
    async getTestcases(problemId, visibility) {
      const row = await db.$transaction(
        (tx) =>
          tx.problem.findUnique({
            where: { id: problemId, status: "PUBLISHED" },
            select: {
              version: true,
              linkedPatterns: {
                where: { pattern: { version: { gt: 0 } } },
                select: { patternId: true },
              },
              testcases: {
                where: { visibility },
                orderBy: { ordinal: "asc" },
                select: {
                  ordinal: true,
                  inputRef: true,
                  expectedRef: true,
                  inputHash: true,
                  expectedHash: true,
                  weight: true,
                },
              },
            },
          }),
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
      if (!row) return null;
      const { linkedPatterns, ...data } = row;
      return {
        problemId,
        ...data,
        patternIds: visibility === "HIDDEN" ? linkedPatterns.map(({ patternId }) => patternId) : [],
      };
    },
  };
}
