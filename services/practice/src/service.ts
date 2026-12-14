import { createHash } from "node:crypto";
import type { SubmissionRequest } from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { SubmissionRepository } from "./repository";

export class PracticeService {
  constructor(private readonly repository: SubmissionRepository) {}

  createSubmission(userId: string, input: SubmissionRequest) {
    const body = [input.problemId, input.language, input.kind, input.code, input.stdin ?? null];
    const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
    return this.repository.create(userId, input, hash);
  }

  async getProgress(userId: string) {
    const [solvedCount, patternLoopsCompleted] = await Promise.all([
      this.repository.countSolved(userId),
      this.repository.countPatternLoops(userId),
    ]);
    return { solvedCount, patternLoopsCompleted };
  }

  recordPatternView(userId: string, patternId: string) {
    return this.repository.recordPatternView(userId, patternId);
  }
  getPatternLearning(userId: string, patternId: string) {
    return this.repository.getPatternLearning(userId, patternId);
  }

  async getSubmission(userId: string, id: string) {
    const row = await this.repository.get(userId, id);
    if (!row) throw new AppError({ code: "NOT_FOUND", message: "Submission not found" });
    return row;
  }

  listProblemSubmissions(
    userId: string,
    problemId: string,
    cursor: string | undefined,
    limit: number,
  ) {
    return this.repository.history(userId, problemId, cursor, limit);
  }
}
