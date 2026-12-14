import {
  type AdminDraft,
  type CatalogDraftContent,
  type CatalogSolutions,
  type CatalogTestcases,
  catalogDraftContentSchema,
  type DraftRevision,
  SUBJECTS,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import { z } from "zod";
import {
  type CatalogDraft,
  Prisma,
  type PrismaClient,
} from "../node_modules/.prisma/catalog-client/index.js";
import type { BlobStore } from "./blob-store";
import type { ReferenceValidator } from "./reference-validator";

const storedTestcases = z.array(
  z.object({
    ordinal: z.number().int(),
    visibility: z.enum(["PUBLIC", "HIDDEN"]),
    inputRef: z.string(),
    expectedRef: z.string(),
    inputHash: z.string(),
    expectedHash: z.string(),
    sizeBytes: z.number().int(),
    weight: z.number().int(),
  }),
);
const storedSolutions = z.array(
  z.object({
    language: z.string(),
    codeRef: z.string(),
    hash: z.string().optional(),
    sizeBytes: z.number().int().optional(),
  }),
);

function readDraft(row: CatalogDraft) {
  return {
    content: catalogDraftContentSchema.parse(row.content),
    testcases: storedTestcases.parse(row.testcases),
    solutions: storedSolutions.parse(row.solutions),
  };
}

function adminDraft(row: CatalogDraft): AdminDraft {
  const { content, testcases, solutions } = readDraft(row);
  return {
    id: row.id,
    revision: row.revision,
    publishedVersion: row.publishedVersion,
    content,
    testcaseCount: testcases.length,
    solutionLanguages: solutions.map(({ language }) => language),
  };
}

function conflict(
  message = "Draft revision changed. Retrieve the latest draft and retry.",
): AppError {
  return new AppError({ code: "CONFLICT", message });
}

function enforceUploadSize(value: unknown) {
  if (Buffer.byteLength(JSON.stringify(value)) > 768 * 1024) {
    throw new AppError({ code: "INVALID_ARGUMENT", message: "Artifact request exceeds 768 KiB" });
  }
}

export function createCatalogAuthoring(
  db: PrismaClient,
  blobs: BlobStore,
  validator: ReferenceValidator,
) {
  async function find(id: string): Promise<CatalogDraft> {
    const row = await db.catalogDraft.findUnique({ where: { id, deletedAt: null } });
    if (!row) throw new AppError({ code: "NOT_FOUND", message: "Problem draft not found" });
    return row;
  }

  async function current({ id, expectedRevision }: DraftRevision): Promise<CatalogDraft> {
    const row = await find(id);
    if (row.revision !== expectedRevision) throw conflict();
    return row;
  }

  async function change(
    tx: Prisma.TransactionClient,
    draft: DraftRevision,
    actor: string,
    data: Prisma.CatalogDraftUpdateInput,
  ) {
    try {
      return await tx.catalogDraft.update({
        where: { id: draft.id, deletedAt: null, revision: draft.expectedRevision },
        data: { ...data, updatedBy: actor, revision: { increment: 1 } },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw conflict();
      }
      throw error;
    }
  }

  return {
    async get(id: string) {
      return adminDraft(await find(id));
    },

    async listVersions(id: string, beforeVersion: number | undefined, limit: number) {
      const draft = await db.catalogDraft.findUnique({ where: { id }, select: { id: true } });
      if (!draft) throw new AppError({ code: "NOT_FOUND", message: "Problem draft not found" });
      const versions = await db.catalogVersion.findMany({
        where: { problemId: id, version: beforeVersion ? { lt: beforeVersion } : undefined },
        orderBy: { version: "desc" },
        take: limit + 1,
        select: { version: true, revision: true, publishedBy: true, publishedAt: true },
      });
      return {
        versions: versions.slice(0, limit).map((row) => ({
          version: row.version,
          draftRevision: row.revision,
          publishedBy: row.publishedBy ?? "",
          publishedAt: row.publishedAt?.toISOString() ?? "",
        })),
        nextCursor: versions.length > limit ? (versions[limit - 1]?.version ?? 0) : 0,
      };
    },

    async create(content: CatalogDraftContent, actor: string) {
      return adminDraft(await db.catalogDraft.create({ data: { content, updatedBy: actor } }));
    },

    async update(draft: DraftRevision, content: CatalogDraftContent, actor: string) {
      await current(draft);
      return adminDraft(await change(db, draft, actor, { content }));
    },

    async setTestcases(draft: DraftRevision, testcases: CatalogTestcases, actor: string) {
      enforceUploadSize(testcases);
      await current(draft);
      const records: z.infer<typeof storedTestcases> = [];
      const deadline = AbortSignal.timeout(20_000);
      const batchSize = 8;
      for (let start = 0; start < testcases.length; start += batchSize) {
        const batch = await Promise.all(
          testcases.slice(start, start + batchSize).map(async (testcase, index) => {
            const [input, expected] = await Promise.all([
              blobs.put(testcase.input, deadline),
              blobs.put(testcase.expectedOutput, deadline),
            ]);
            return {
              ordinal: start + index,
              visibility: testcase.visibility,
              weight: testcase.weight,
              inputRef: input.key,
              inputHash: input.hash,
              expectedRef: expected.key,
              expectedHash: expected.hash,
              sizeBytes: input.sizeBytes + expected.sizeBytes,
            };
          }),
        );
        records.push(...batch);
      }
      return adminDraft(await change(db, draft, actor, { testcases: records }));
    },

    async setSolutions(draft: DraftRevision, solutions: CatalogSolutions, actor: string) {
      enforceUploadSize(solutions);
      await current(draft);
      const records = await Promise.all(
        solutions.map(async ({ code, language }) => {
          const { key, hash, sizeBytes } = await blobs.put(code);
          return { language, codeRef: key, hash, sizeBytes };
        }),
      );
      return adminDraft(await change(db, draft, actor, { solutions: records }));
    },

    async publish(draft: DraftRevision, actor: string) {
      const row = await current(draft);
      if (row.publishedRevision === row.revision) {
        return { id: row.id, version: row.publishedVersion, revision: row.revision };
      }
      const snapshot = readDraft(row);
      const { content, testcases, solutions } = snapshot;
      if (!testcases.some(({ visibility }) => visibility === "HIDDEN") || solutions.length === 0) {
        throw new AppError({
          code: "INVALID_ARGUMENT",
          message: "Publishing requires a hidden testcase and a reference solution",
        });
      }
      if (
        !(await validator.validate({
          problemId: row.id,
          draftRevision: row.revision,
          testcases: testcases.map(
            ({ ordinal, inputRef, expectedRef, inputHash, expectedHash }) => ({
              ordinal,
              inputRef,
              expectedRef,
              inputHash,
              expectedHash,
            }),
          ),
          solutions: solutions.map(({ language, codeRef }) => ({ language, codeRef })),
        }))
      ) {
        throw new AppError({
          code: "INVALID_ARGUMENT",
          message: "Reference solutions failed validation",
        });
      }

      const version = row.publishedVersion + 1;
      try {
        return await db.$transaction(async (tx) => {
          const updated = await change(tx, draft, actor, {
            publishedVersion: version,
            publishedRevision: row.revision + 1,
          });
          const { examples, templates, ...fields } = content;
          const projection = { ...fields, status: "PUBLISHED" as const, version };
          await tx.problem.upsert({
            where: { id: row.id },
            create: { id: row.id, ...projection },
            update: projection,
          });
          await tx.problemExample.deleteMany({ where: { problemId: row.id } });
          await tx.problemTemplate.deleteMany({ where: { problemId: row.id } });
          await tx.testCase.deleteMany({ where: { problemId: row.id } });
          await tx.referenceSolution.deleteMany({ where: { problemId: row.id } });
          await tx.problemExample.createMany({
            data: examples.map((example, ordinal) => ({ ...example, ordinal, problemId: row.id })),
          });
          await tx.problemTemplate.createMany({
            data: templates.map((template) => ({ ...template, problemId: row.id })),
          });
          await tx.testCase.createMany({
            data: testcases.map((testcase) => ({ ...testcase, problemId: row.id })),
          });
          await tx.referenceSolution.createMany({
            data: solutions.map(({ language, codeRef }) => ({
              problemId: row.id,
              language,
              codeRef,
              validatedAt: new Date(),
              validatedBy: actor,
            })),
          });
          await tx.catalogVersion.create({
            data: {
              problemId: row.id,
              version,
              revision: row.revision,
              snapshot,
              publishedBy: actor,
            },
          });
          await tx.catalogOutbox.create({
            data: {
              problemId: row.id,
              version,
              actorId: actor,
              operation: "publish",
              subject:
                version === 1 ? SUBJECTS.catalogProblemPublished : SUBJECTS.catalogProblemUpdated,
            },
          });
          return { id: row.id, version, revision: updated.revision };
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw conflict("Problem slug or source identifier is already published");
        }
        throw error;
      }
    },

    async delete(draft: DraftRevision, actor: string) {
      const row = await current(draft);
      return db.$transaction(async (tx) => {
        const updated = await change(tx, draft, actor, { deletedAt: new Date() });
        await tx.problem.deleteMany({ where: { id: row.id } });
        await tx.catalogOutbox.create({
          data: {
            problemId: row.id,
            version: row.publishedVersion,
            actorId: actor,
            operation: "delete",
            subject: SUBJECTS.catalogProblemUpdated,
          },
        });
        return { id: row.id, version: row.publishedVersion, revision: updated.revision };
      });
    },
  };
}

export type CatalogAuthoring = ReturnType<typeof createCatalogAuthoring>;
