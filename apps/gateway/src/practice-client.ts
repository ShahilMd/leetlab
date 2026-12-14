import { credentials, Metadata } from "@grpc/grpc-js";
import {
  type ListProblemSubmissionsRequest,
  type ListProblemSubmissionsResponse,
  type PatternLearningState,
  type PracticeProgress,
  type SubmissionRequest,
  SubmissionServiceClient,
  type SubmissionView,
} from "@leetlab/contracts";
import { invoke } from "./grpc-client";

export interface PracticeClient {
  create(input: SubmissionRequest, token: string): Promise<SubmissionView>;
  recordPatternView(patternId: string, token: string): Promise<PatternLearningState>;
  getPatternLearning(patternId: string, token: string): Promise<PatternLearningState>;
  progress(token: string): Promise<PracticeProgress>;
  get(id: string, token: string): Promise<SubmissionView>;
  history(
    input: ListProblemSubmissionsRequest,
    token: string,
  ): Promise<ListProblemSubmissionsResponse>;
}

function authorization(token: string) {
  const metadata = new Metadata();
  metadata.set("authorization", `Bearer ${token}`);
  return metadata;
}

export function createPracticeClient(url: string): PracticeClient & { close(): void } {
  const client = new SubmissionServiceClient(url, credentials.createInsecure());
  return {
    create: (input, token) =>
      invoke(client.createSubmission.bind(client), input, 2000, authorization(token)),
    recordPatternView: (patternId, token) =>
      invoke(client.recordPatternView.bind(client), { patternId }, 2000, authorization(token)),
    getPatternLearning: (patternId, token) =>
      invoke(client.getPatternLearning.bind(client), { patternId }, 500, authorization(token)),
    progress: (token) => invoke(client.getProgress.bind(client), {}, 500, authorization(token)),
    get: (id, token) =>
      invoke(client.getSubmission.bind(client), { id }, 500, authorization(token)),
    history: (input, token) =>
      invoke(client.listProblemSubmissions.bind(client), input, 500, authorization(token)),
    close: () => client.close(),
  };
}
