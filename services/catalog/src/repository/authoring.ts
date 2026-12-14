import { catalogDraftContentSchema, type DraftRevision, SUBJECTS } from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import { z } from "zod";
import {
  type CatalogDraft,
  Prisma,
  type PrismaClient,
} from "../../node_modules/.prisma/catalog-client/index.js";
import {
  type AuthoringRepository,
  type DraftRecord,
  type DraftSnapshot,
  draftConflict,
} from "../repository";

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

function readDraft(row: Pick<CatalogDraft, "content" | "testcases" | "solutions">): DraftSnapshot {
  return {
    content: catalogDraftContentSchema.parse(row.content),
    testcases: storedTestcases.parse(row.testcases),
    solutions: storedSolutions.parse(row.solutions),
  };
}

async function bumpGeneration(tx: Prisma.TransactionClient) {
  await tx.catalogGeneration.update({ where: { id: 1 }, data: { version: { increment: 1 } } });
}

export function createAuthoringRepository(db: PrismaClient): AuthoringRepository {
  async function find(id: string): Promise<DraftRecord> {
    const row = await db.catalogDraft.findUnique({ where: { id, deletedAt: null } });
    if (!row) throw new AppError({ code: "NOT_FOUND", message: "Problem draft not found" });
    return { ...row, ...readDraft(row) };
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
        throw draftConflict();
      }
      throw error;
    }
  }

  return {
    find,
    async create(content, actor) {
      const row = await db.catalogDraft.create({ data: { content, updatedBy: actor } });
      return { ...row, ...readDraft(row) };
    },
    async change(draft, actor, changes) {
      const row = await change(db, draft, actor, changes);
      return { ...row, ...readDraft(row) };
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

    async publish(draft, row, snapshot, actor) {
      const { content, testcases, solutions } = snapshot;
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
              snapshot: { ...snapshot },
              publishedBy: actor,
            },
          });
          await bumpGeneration(tx);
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
          throw draftConflict("Problem slug or source identifier is already published");
        }
        throw error;
      }
    },

    async delete(draft, row, actor) {
      return db.$transaction(async (tx) => {
        const updated = await change(tx, draft, actor, { deletedAt: new Date() });
        await tx.problem.deleteMany({ where: { id: row.id } });
        await bumpGeneration(tx);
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
