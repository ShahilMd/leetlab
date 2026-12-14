import { z } from "zod";

export const problemDifficultySchema = z.enum(["EASY", "MEDIUM", "HARD"]);
export const problemSourceSchema = z.enum(["LEETCODE", "GFG", "HACKERRANK", "ORIGINAL"]);
export const problemIdSchema = z.uuid();

export const problemListQuerySchema = z.object({
  difficulty: problemDifficultySchema.optional(),
  tag: z.string().trim().min(1).max(64).optional(),
  pattern: z.string().trim().min(1).max(80).optional(),
  source: problemSourceSchema.optional(),
  q: z.string().trim().min(1).max(200).optional(),
  cursor: problemIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const problemSummarySchema = z.object({
  id: problemIdSchema,
  slug: z.string(),
  title: z.string(),
  difficulty: problemDifficultySchema,
  source: problemSourceSchema,
  sourceUrl: z.string(),
  tags: z.array(z.string()),
});

export const publicProblemSchema = problemSummarySchema.extend({
  statement: z.string(),
  constraints: z.array(z.string()),
  examples: z.array(
    z.object({
      input: z.string(),
      output: z.string(),
      explanation: z.string(),
    }),
  ),
  templates: z.array(z.object({ language: z.string(), code: z.string() })),
});
