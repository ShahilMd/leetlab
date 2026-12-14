import { z } from "zod";
import { problemDifficultySchema, problemIdSchema, problemSourceSchema } from "./catalog";

const languageSchema = z.enum(["python", "javascript", "java", "cpp"]);
const codeSchema = z.string().min(1).max(65_536);
const slugSchema = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const linkSchema = z.url({ protocol: /^https?$/ }).max(2048);
const unique = (values: string[]) => new Set(values).size === values.length;

export const catalogCodeSchema = z.object({ language: languageSchema, code: codeSchema });
export const catalogDraftContentSchema = z
  .object({
    slug: slugSchema,
    title: z.string().trim().min(1).max(200),
    source: problemSourceSchema,
    sourceProblemId: z.string().trim().min(1).max(200),
    sourceUrl: z.union([linkSchema, z.literal("")]),
    difficulty: problemDifficultySchema,
    tags: z.array(z.string().trim().min(1).max(64)).max(30).refine(unique),
    patternSlugs: z.array(slugSchema).max(30).refine(unique),
    statement: z.string().trim().min(1).max(65_536),
    constraints: z.array(z.string().min(1).max(1500)).max(30),
    examples: z
      .array(
        z.object({
          input: z.string().max(4096),
          output: z.string().max(4096),
          explanation: z.string().max(4096),
        }),
      )
      .max(20),
    templates: z
      .array(catalogCodeSchema)
      .max(4)
      .refine((items) => unique(items.map(({ language }) => language))),
  })
  .refine(({ source, sourceUrl }) => source === "ORIGINAL" || sourceUrl !== "", {
    message: "A source URL is required for imported problems",
    path: ["sourceUrl"],
  });

export const catalogTestcasesSchema = z
  .array(
    z.object({
      visibility: z.enum(["PUBLIC", "HIDDEN"]),
      input: z.string().max(65_536),
      expectedOutput: z.string().max(65_536),
      weight: z.number().int().min(1).max(100),
    }),
  )
  .max(100);

export const catalogSolutionsSchema = z
  .array(catalogCodeSchema)
  .max(4)
  .refine((items) => unique(items.map(({ language }) => language)));

export const catalogExpectedRevisionSchema = z.number().int().min(1).max(2_147_483_646);
export const catalogDraftRevisionSchema = z.object({
  id: problemIdSchema,
  expectedRevision: catalogExpectedRevisionSchema,
});

export const catalogAdminDraftSchema = z.object({
  id: problemIdSchema,
  revision: z.number().int().positive(),
  publishedVersion: z.number().int().nonnegative(),
  content: catalogDraftContentSchema,
  testcaseCount: z.number().int().nonnegative(),
  solutionLanguages: z.array(languageSchema),
});

export const catalogPublishedRevisionSchema = z.object({
  id: problemIdSchema,
  revision: z.number().int().positive(),
  version: z.number().int().nonnegative(),
});

export type CatalogDraftContent = z.infer<typeof catalogDraftContentSchema>;
export type CatalogTestcases = z.infer<typeof catalogTestcasesSchema>;
export type CatalogSolutions = z.infer<typeof catalogSolutionsSchema>;

export const catalogVersionQuerySchema = z.object({
  cursor: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const catalogVersionSummarySchema = z.object({
  version: z.number().int().positive(),
  draftRevision: z.number().int().positive(),
  publishedBy: z.uuid().nullable(),
  publishedAt: z.iso.datetime().nullable(),
});
