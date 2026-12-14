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
export const submissionViewSchema = z.object({
  id: problemIdSchema,
  problemId: problemIdSchema,
  language: submissionLanguageSchema,
  kind: submissionKindSchema,
  status: z.enum(["QUEUED", "RUNNING", "DONE", "FAILED"]),
  createdAt: z.iso.datetime(),
  verdict: z.string().optional(),
});
export const submissionHistoryQuerySchema = z.object({
  cursor: problemIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const executionRequestedEventSchema = z.strictObject({ submissionId: problemIdSchema });
export type SubmissionRequest = z.infer<typeof submissionRequestSchema>;
