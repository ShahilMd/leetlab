import type { CompleteExecutionRequest, ExecutionJob } from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { PrismaClient } from "../../node_modules/.prisma/practice-client/index.js";

import { completePatternLoops, lockLearner } from "./pattern-learning";

export function createExecutionRepository(db: PrismaClient) {
  return {
    async claim(id: string, delivery: number): Promise<ExecutionJob> {
      return db.$transaction(async (tx) => {
        const claimed = await tx.submission.updateMany({
          where: { id, delivery: { lt: delivery }, status: { in: ["QUEUED", "RUNNING"] } },
          data: { delivery, status: "RUNNING" },
        });
        const row = await tx.submission.findUnique({ where: { id } });
        if (!row) throw new AppError({ code: "NOT_FOUND", message: "Submission not found" });
        const terminal = row.status === "DONE" || row.status === "FAILED";
        if (!terminal && claimed.count === 0) {
          throw new AppError({ code: "CONFLICT", message: "Submission is already claimed" });
        }
        return {
          id,
          problemId: row.problemId,
          language: row.language,
          kind: row.kind,
          delivery: row.delivery,
          code: terminal ? "" : row.code,
          stdin: terminal ? undefined : (row.stdin ?? undefined),
          terminal,
        };
      });
    },

    async complete(input: CompleteExecutionRequest): Promise<ExecutionJob> {
      return db.$transaction(async (tx) => {
        const row = await tx.submission.findUnique({ where: { id: input.id } });
        if (!row) throw new AppError({ code: "NOT_FOUND", message: "Submission not found" });
        const terminal = {
          id: row.id,
          problemId: row.problemId,
          language: row.language,
          kind: row.kind,
          delivery: row.delivery,
          code: "",
          stdin: undefined,
          terminal: true,
        };
        if (row.status === "DONE" || row.status === "FAILED") return terminal;

        const accepted = row.kind === "SUBMIT" && input.verdict === "ACCEPTED";
        if (accepted && input.patternIds.length) await lockLearner(tx, row.userId);
        const failed = input.verdict === "JUDGE_ERROR" || input.verdict === "PROBLEM_UNAVAILABLE";
        const results = input.results.map(({ stdout, ...result }) =>
          row.kind === "RUN" && row.stdin !== null && stdout !== undefined
            ? { ...result, stdout }
            : result,
        );
        const applied = await tx.submission.updateMany({
          where: { id: row.id, delivery: input.delivery, status: "RUNNING" },
          data: { status: failed ? "FAILED" : "DONE", verdict: input.verdict, results },
        });
        if (applied.count === 0) {
          throw new AppError({ code: "CONFLICT", message: "Submission claim changed" });
        }
        if (accepted) {
          await tx.solvedProblem.createMany({
            data: [{ userId: row.userId, problemId: row.problemId }],
            skipDuplicates: true,
          });
          await completePatternLoops(tx, row.userId, input.patternIds);
        }
        return terminal;
      });
    },
  };
}

export type ExecutionRepository = ReturnType<typeof createExecutionRepository>;
