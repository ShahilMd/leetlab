import { status } from "@grpc/grpc-js";
import {
  type CompleteExecutionRequest,
  type ExecutionJob,
  type ExecutionTestResult,
  submissionLanguageSchema,
} from "@leetlab/contracts";
import type { ArtifactStore } from "./adapters/artifact-store";
import type { Judge } from "./adapters/judge0";
import type { ExecutionClients } from "./clients";

function isNotFound(error: unknown) {
  return error instanceof Error && "code" in error && error.code === status.NOT_FOUND;
}

export function createSubmissionJudge(
  catalog: Pick<ExecutionClients, "getTestcases">,
  artifacts: ArtifactStore,
  judge: Judge,
) {
  return async (job: ExecutionJob): Promise<CompleteExecutionRequest> => {
    const signal = AbortSignal.timeout(22_000);
    const base = { id: job.id, delivery: job.delivery };
    const unavailable = { ...base, verdict: "PROBLEM_UNAVAILABLE", results: [], patternIds: [] };
    const language = submissionLanguageSchema.parse(job.language);
    const custom = job.kind === "RUN" && job.stdin !== undefined;
    // A custom run still verifies the problem exists. Only RUN may inspect public cases.
    const plan = await catalog
      .getTestcases(job.problemId, job.kind === "SUBMIT" ? "HIDDEN" : "PUBLIC")
      .catch((error: unknown) => {
        if (isNotFound(error)) return null;
        throw error;
      });
    if (!plan || (!custom && plan.testcases.length === 0)) return unavailable;

    try {
      const results: ExecutionTestResult[] = [];
      if (custom) {
        const [result] = await judge.runBatch(
          [{ language, code: job.code, stdin: job.stdin ?? "" }],
          signal,
        );
        if (!result) throw new Error("Judge returned an incomplete run");
        results.push({ ordinal: 0, ...result });
      } else {
        for (let offset = 0; offset < plan.testcases.length; offset += 10) {
          const cases = plan.testcases.slice(offset, offset + 10);
          const inputs = await Promise.all(
            cases.map(async (testcase) => ({
              language,
              code: job.code,
              stdin: await artifacts.read(testcase.inputRef, signal),
              expectedOutput: await artifacts.read(testcase.expectedRef, signal),
            })),
          );
          const batch = await judge.runBatch(inputs, signal);
          if (batch.length !== cases.length) throw new Error("Judge returned an incomplete batch");
          for (const [index, testcase] of cases.entries()) {
            const result = batch[index];
            if (!result) throw new Error("Judge returned an incomplete case");
            results.push({
              ordinal: testcase.ordinal,
              verdict: result.verdict,
              runtimeMs: result.runtimeMs,
              memoryKb: result.memoryKb,
            });
          }
        }
      }
      const failure = results.find(
        ({ verdict }) => verdict !== "ACCEPTED" && verdict !== "COMPLETED",
      );
      return {
        ...base,
        verdict: failure?.verdict ?? (custom ? "COMPLETED" : "ACCEPTED"),
        results,
        patternIds: job.kind === "SUBMIT" && !failure ? plan.patternIds : [],
      };
    } catch (error) {
      if (signal.aborted)
        return { ...base, verdict: "TIME_LIMIT_EXCEEDED", results: [], patternIds: [] };
      throw error;
    }
  };
}
