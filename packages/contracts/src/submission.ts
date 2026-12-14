import { z } from "zod";
import { problemIdSchema } from "./catalog";

const bytes = (value: string) => new TextEncoder().encode(value).length;
const boundedText = z.string().refine((value) => bytes(value) <= 65_536, "Must fit within 64 KiB");

export const submissionLanguageSchema = z.enum(["python", "javascript", "java", "cpp"]);
export const submissionKindSchema = z.enum(["RUN", "SUBMIT"]);
export const submissionIdempotencySchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\x21-\x7e]+$/);
export const createSubmissionSchema = z.strictObject({
  problemId: problemIdSchema,
  language: submissionLanguageSchema,
  code: boundedText.refine((value) => value.trim().length > 0, "Source code is required"),
});
export const runSubmissionSchema = createSubmissionSchema.extend({
  stdin: boundedText.optional(),
});
export const submissionRequestSchema = runSubmissionSchema
  .extend({
    kind: submissionKindSchema,
    idempotencyKey: submissionIdempotencySchema,
  })
  .refine((input) => input.kind === "RUN" || input.stdin === undefined, {
    path: ["stdin"],
    message: "Custom input is only supported for runs",
  });

/**
 * Terminal verdicts a judge may report. Judge0 Community Edition exposes no
 * memory-limit status, so an exhausted memory limit surfaces as RUNTIME_ERROR
 * rather than a distinct verdict.
 */
export const verdictSchema = z.enum([
  "ACCEPTED",
  "WRONG_ANSWER",
  "TIME_LIMIT_EXCEEDED",
  "COMPILATION_ERROR",
  "RUNTIME_ERROR",
  "INTERNAL_ERROR",
]);
export type Verdict = z.infer<typeof verdictSchema>;

export const MAX_TESTCASES_PER_SUBMISSION = 100;
const boundedCaseOutput = z.string().max(4096);

export const executionCaseResultSchema = z.strictObject({
  ordinal: z.number().int().nonnegative(),
  verdict: verdictSchema,
  passed: z.boolean(),
  timeMs: z.number().nonnegative().nullish(),
  memoryKb: z.number().nonnegative().nullish(),
  stdout: boundedCaseOutput.nullish(),
  stderr: boundedCaseOutput.nullish(),
});
export type ExecutionCaseResult = z.infer<typeof executionCaseResultSchema>;

/**
 * Full execution payload for private transport. The request event carries only an ID.
 */
export const executionReplayPayloadSchema = z.strictObject({
  submissionId: problemIdSchema,
  userId: problemIdSchema,
  problemId: problemIdSchema,
  kind: submissionKindSchema,
  language: submissionLanguageSchema,
  code: boundedText,
  stdin: boundedText.optional(),
  requestedAt: z.iso.datetime(),
});
export type ExecutionReplayPayload = z.infer<typeof executionReplayPayloadSchema>;

/** Payload of leetlab.execution.completed.v1. */
export const executionCompletedEventSchema = z.strictObject({
  submissionId: problemIdSchema,
  verdict: verdictSchema,
  passed: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  cases: z.array(executionCaseResultSchema).max(MAX_TESTCASES_PER_SUBMISSION),
  message: z.string().max(512).optional(),
  completedAt: z.iso.datetime(),
});
export type ExecutionCompletedEvent = z.infer<typeof executionCompletedEventSchema>;

/**
 * Payload of leetlab.execution.dlq.v1. The job exhausted its bounded retries
 * and will not be redelivered.
 */
export const executionDeadLetterEventSchema = z.strictObject({
  submissionId: problemIdSchema,
  attempts: z.number().int().positive(),
  reason: z.string().min(1).max(512),
  failedAt: z.iso.datetime(),
});
export type ExecutionDeadLetterEvent = z.infer<typeof executionDeadLetterEventSchema>;
export const executionVerdictSchema = z.enum([
  ...verdictSchema.options,
  "COMPLETED",
  "JUDGE_ERROR",
  "PROBLEM_UNAVAILABLE",
]);
export const executionResultSchema = z.object({
  ordinal: z.number().int().nonnegative().max(100),
  verdict: executionVerdictSchema,
  stdout: z.string().max(4096).optional(),
  runtimeMs: z.number().int().nonnegative().optional(),
  memoryKb: z.number().int().nonnegative().optional(),
});
export const executionCompleteSchema = z.object({
  id: problemIdSchema,
  delivery: z.number().int().positive().max(2_147_483_647),
  verdict: executionVerdictSchema,
  results: z.array(executionResultSchema).max(100),
  patternIds: z.array(problemIdSchema).default([]),
});

export const submissionViewSchema = z.object({
  id: problemIdSchema,
  problemId: problemIdSchema,
  language: submissionLanguageSchema,
  kind: submissionKindSchema,
  status: z.enum(["QUEUED", "RUNNING", "DONE", "FAILED"]),
  createdAt: z.iso.datetime(),
  verdict: executionVerdictSchema.optional(),
  results: z.array(executionResultSchema),
});
export const submissionHistoryQuerySchema = z.object({
  cursor: problemIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const executionRequestedEventSchema = z.strictObject({ submissionId: problemIdSchema });
export type SubmissionRequest = z.infer<typeof submissionRequestSchema>;

export const patternLearningStateSchema = z.object({
  status: z.enum(["NOT_STARTED", "IN_PROGRESS", "MASTERED"]),
  completedAt: z.iso.datetime().optional(),
});
