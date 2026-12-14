import { z } from "zod";
import { problemDifficultySchema, problemIdSchema } from "./catalog";
import { catalogCodeSchema } from "./catalog-admin";

export const patternSlugSchema = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const category = patternSlugSchema;
const text = z.string().trim().min(1).max(2000);
const unique = (values: string[]) => new Set(values).size === values.length;
const limit = z.coerce.number().int().min(1).max(100).default(20);

export const patternListSchema = z.object({
  category: category.optional(),
  difficulty: problemDifficultySchema.optional(),
  sort: z.enum(["slug", "-slug"]).default("slug"),
  cursor: patternSlugSchema.optional(),
  limit,
});
export const patternProblemListSchema = z.object({
  difficulty: problemDifficultySchema.optional(),
  cursor: problemIdSchema.optional(),
  limit,
});
export const patternContentSchema = z.object({
  title: z.string().trim().min(1).max(160),
  category,
  difficulty: problemDifficultySchema,
  definition: text,
  complexity: text,
  cues: z
    .array(z.object({ text, example: text }))
    .min(1)
    .max(20),
  antiSignals: z.array(text).min(1).max(20),
  pitfalls: z.array(text).min(1).max(20),
  lessons: z
    .array(
      z.object({
        slug: patternSlugSchema,
        title: z.string().trim().min(1).max(160),
        markdown: z.string().trim().min(1).max(16_000),
      }),
    )
    .max(10)
    .refine((lessons) => unique(lessons.map(({ slug }) => slug))),
  referenceCode: z
    .array(catalogCodeSchema)
    .min(1)
    .max(4)
    .refine((snippets) => unique(snippets.map(({ language }) => language))),
});
export const patternAuthoringSchema = z.object({
  content: patternContentSchema,
  problemIds: z.array(problemIdSchema).max(200).refine(unique),
});
export const patternCreateSchema = patternAuthoringSchema.extend({ slug: patternSlugSchema });
export const patternSummarySchema = patternContentSchema
  .pick({ title: true, category: true, difficulty: true })
  .extend({
    id: problemIdSchema,
    slug: patternSlugSchema,
    version: z.number().int().positive(),
  });
export const patternDetailSchema = z.object({
  summary: patternSummarySchema,
  content: patternContentSchema,
});
export const patternDraftSchema = patternCreateSchema.extend({
  id: problemIdSchema,
  revision: z.number().int().positive(),
  publishedVersion: z.number().int().nonnegative(),
});
export type PatternAuthoringInput = z.infer<typeof patternAuthoringSchema>;
export type PatternListQuery = z.infer<typeof patternListSchema>;
export type PatternProblemListQuery = z.infer<typeof patternProblemListSchema>;
