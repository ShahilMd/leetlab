import type {
  ListProblemSubmissionsResponse,
  PatternLearningState,
  SubmissionRequest,
  SubmissionView,
} from "@leetlab/contracts";

export interface SubmissionRepository {
  create(userId: string, input: SubmissionRequest, requestHash: string): Promise<SubmissionView>;
  countSolved(userId: string): Promise<number>;
  countPatternLoops(userId: string): Promise<number>;
  recordPatternView(userId: string, patternId: string): Promise<PatternLearningState>;
  getPatternLearning(userId: string, patternId: string): Promise<PatternLearningState>;
  get(userId: string, id: string): Promise<SubmissionView | null>;
  history(
    userId: string,
    problemId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<ListProblemSubmissionsResponse>;
}

export interface ExecutionOutbox {
  pending(): Promise<{ submissionId: string }[]>;
  markDelivered(submissionId: string): Promise<void>;
}
