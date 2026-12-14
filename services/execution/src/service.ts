import { AppError } from "@leetlab/errors";
import { z } from "zod";
import { type ArtifactStore, artifactRef } from "./adapters/artifact-store";
import type { Judge } from "./adapters/judge0";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const ref = z.string().regex(artifactRef);
export const validationRequest = z.object({
  problemId: z.uuid(),
  draftRevision: z.number().int().positive(),
  testcases: z
    .array(
      z
        .object({
          ordinal: z.number().int().nonnegative(),
          inputRef: ref,
          expectedRef: ref,
          inputHash: hash,
          expectedHash: hash,
        })
        .refine(
          (test) =>
            test.inputRef.endsWith(test.inputHash) && test.expectedRef.endsWith(test.expectedHash),
        ),
    )
    .min(1)
    .max(100)
    .refine((cases) => new Set(cases.map((test) => test.ordinal)).size === cases.length),
  solutions: z
    .array(
      z.object({
        language: z.enum(["python", "javascript", "java", "cpp"]),
        codeRef: ref,
      }),
    )
    .min(1)
    .max(4)
    .refine(
      (solutions) => new Set(solutions.map(({ language }) => language)).size === solutions.length,
    ),
});

export class ExecutionService {
  private active = 0;

  constructor(
    private readonly artifacts: ArtifactStore,
    private readonly judge: Judge,
  ) {}

  async validateReferenceSolutions(input: z.infer<typeof validationRequest>, signal: AbortSignal) {
    if (this.active >= 2) {
      throw new AppError({ code: "RESOURCE_EXHAUSTED", message: "Reference validation is busy" });
    }
    this.active++;
    try {
      const solutions = await Promise.all(
        input.solutions.map(async ({ language, codeRef }) => ({
          language,
          code: await this.artifacts.read(codeRef, signal),
        })),
      );
      for (let start = 0; start < input.testcases.length; start += 5) {
        const tests = await Promise.all(
          input.testcases.slice(start, start + 5).map(async (test) => {
            const [stdin, expectedOutput] = await Promise.all([
              this.artifacts.read(test.inputRef, signal),
              this.artifacts.read(test.expectedRef, signal),
            ]);
            return { stdin, expectedOutput };
          }),
        );
        const cases = tests.flatMap((test) =>
          solutions.map((solution) => ({ ...test, ...solution })),
        );
        const results = await this.judge.runBatch(cases, signal);
        if (results.length !== cases.length) {
          throw new AppError({ code: "UNAVAILABLE", message: "Judge returned incomplete results" });
        }
        if (!results.every(({ verdict }) => verdict === "ACCEPTED")) return { passed: false };
      }
      return { passed: true };
    } finally {
      this.active--;
    }
  }
}
