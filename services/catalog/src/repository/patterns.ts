import {
  type PatternAuthoringInput,
  type PatternListQuery,
  type PatternProblemListQuery,
  patternContentSchema,
  patternSummarySchema,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import {
  type Pattern,
  Prisma,
  type PrismaClient,
} from "../../node_modules/.prisma/catalog-client/index.js";
import { draftConflict } from "../repository";

function missing() {
  return new AppError({ code: "NOT_FOUND", message: "Pattern not found" });
}

function toDraft(row: Pattern) {
  return {
    id: row.id,
    slug: row.slug,
    revision: row.revision,
    publishedVersion: row.version,
    content: patternContentSchema.parse(row.draft),
    problemIds: row.draftProblemIds,
  };
}

export function createPatternRepository(db: PrismaClient) {
  return {
    async list(query: PatternListQuery) {
      const descending = query.sort === "-slug";
      const rows = await db.pattern.findMany({
        where: {
          version: { gt: 0 },
          category: query.category,
          difficulty: query.difficulty,
          slug: query.cursor
            ? descending
              ? { lt: query.cursor }
              : { gt: query.cursor }
            : undefined,
        },
        orderBy: { slug: descending ? "desc" : "asc" },
        select: {
          id: true,
          slug: true,
          title: true,
          category: true,
          difficulty: true,
          version: true,
        },
        take: query.limit + 1,
      });
      return {
        patterns: rows.slice(0, query.limit).map((row) => patternSummarySchema.parse(row)),
        nextCursor: rows.length > query.limit ? (rows[query.limit - 1]?.slug ?? "") : "",
      };
    },

    async detail(slug: string) {
      const row = await db.pattern.findUnique({
        where: { slug, version: { gt: 0 } },
        select: {
          id: true,
          slug: true,
          title: true,
          category: true,
          difficulty: true,
          version: true,
          published: true,
        },
      });
      if (!row) throw missing();
      return {
        summary: patternSummarySchema.parse(row),
        content: patternContentSchema.parse(row.published),
      };
    },

    async linked(slug: string, query: PatternProblemListQuery) {
      return db.$transaction(
        async (tx) => {
          const pattern = await tx.pattern.findUnique({
            where: { slug, version: { gt: 0 } },
            select: { id: true },
          });
          if (!pattern) throw missing();
          const filters = {
            patternId: pattern.id,
            problem: { status: "PUBLISHED" as const, difficulty: query.difficulty },
          };
          const anchor = query.cursor
            ? await tx.patternProblem.findFirst({
                where: { ...filters, problemId: query.cursor },
                select: { position: true },
              })
            : undefined;
          if (query.cursor && !anchor) {
            throw new AppError({
              code: "INVALID_ARGUMENT",
              message: "Invalid linked problem cursor",
            });
          }
          const rows = await tx.patternProblem.findMany({
            where: { ...filters, position: anchor ? { gt: anchor.position } : undefined },
            orderBy: { position: "asc" },
            select: {
              problem: {
                select: {
                  id: true,
                  slug: true,
                  title: true,
                  source: true,
                  sourceUrl: true,
                  difficulty: true,
                  tags: true,
                },
              },
            },
            take: query.limit + 1,
          });
          return {
            problems: rows.slice(0, query.limit).map(({ problem }) => problem),
            nextCursor: rows.length > query.limit ? (rows[query.limit - 1]?.problem.id ?? "") : "",
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
    },

    async preview(id: string) {
      const row = await db.pattern.findUnique({ where: { id } });
      if (!row) throw missing();
      return toDraft(row);
    },

    async create(slug: string, input: PatternAuthoringInput) {
      try {
        return toDraft(
          await db.pattern.create({
            data: { slug, draft: input.content, draftProblemIds: input.problemIds },
          }),
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new AppError({ code: "CONFLICT", message: "Pattern slug already exists" });
        }
        throw error;
      }
    },

    async update(id: string, revision: number, input: PatternAuthoringInput) {
      try {
        return toDraft(
          await db.pattern.update({
            where: { id, revision },
            data: {
              draft: input.content,
              draftProblemIds: input.problemIds,
              revision: { increment: 1 },
            },
          }),
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
          if (!(await db.pattern.findUnique({ where: { id }, select: { id: true } })))
            throw missing();
          throw draftConflict();
        }
        throw error;
      }
    },

    async publish(id: string, revision: number, actor: string) {
      return db.$transaction(async (tx) => {
        const row = await tx.pattern.findUnique({ where: { id } });
        if (!row) throw missing();
        if (revision === row.publishedRevision && revision === row.revision) return toDraft(row);
        if (row.revision !== revision) throw draftConflict();

        const content = patternContentSchema.parse(row.draft);
        const version = row.version + 1;
        const changed = await tx.pattern.updateMany({
          where: { id, revision, version: row.version },
          data: {
            published: content,
            title: content.title,
            category: content.category,
            difficulty: content.difficulty,
            version,
            publishedRevision: revision,
          },
        });
        if (!changed.count) throw draftConflict();

        const linked = await tx.problem.count({
          where: { id: { in: row.draftProblemIds }, status: "PUBLISHED" },
        });
        if (linked !== row.draftProblemIds.length) {
          throw new AppError({
            code: "INVALID_ARGUMENT",
            message: "Linked problems must be published",
          });
        }
        await tx.patternProblem.deleteMany({ where: { patternId: id } });
        await tx.patternProblem.createMany({
          data: row.draftProblemIds.map((problemId, position) => ({
            patternId: id,
            problemId,
            position,
          })),
        });
        await tx.patternVersion.create({
          data: {
            patternId: id,
            version,
            draftRevision: revision,
            snapshot: content,
            problemIds: row.draftProblemIds,
            publishedBy: actor,
          },
        });
        await tx.catalogGeneration.update({
          where: { id: 1 },
          data: { version: { increment: 1 } },
        });
        return toDraft({ ...row, version });
      });
    },
  };
}
