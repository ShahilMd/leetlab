import { Prisma, type PrismaClient } from "../../node_modules/.prisma/catalog-client/index.js";
import type { CatalogRepository } from "../repository";

const summarySelect = {
  id: true,
  slug: true,
  title: true,
  difficulty: true,
  source: true,
  sourceUrl: true,
  tags: true,
} satisfies Prisma.ProblemSelect;

type Summary = Prisma.ProblemGetPayload<{ select: typeof summarySelect }>;

export function createCatalogRepository(db: PrismaClient): CatalogRepository {
  return {
    async list(query) {
      const conditions = [Prisma.sql`status = 'PUBLISHED'`];
      if (query.cursor) conditions.push(Prisma.sql`id > ${query.cursor}::uuid`);
      if (query.difficulty) {
        conditions.push(Prisma.sql`difficulty = ${query.difficulty}::catalog."Difficulty"`);
      }
      if (query.source)
        conditions.push(Prisma.sql`source = ${query.source}::catalog."ProblemSource"`);
      if (query.tag) conditions.push(Prisma.sql`tags @> ARRAY[${query.tag}]::text[]`);
      if (query.pattern) {
        conditions.push(Prisma.sql`(EXISTS (
            SELECT 1 FROM catalog.patterns p
            JOIN catalog.pattern_problems pp ON pp."patternId" = p.id
            WHERE p.slug = ${query.pattern} AND p.version > 0 AND pp."problemId" = problems.id
          ) OR (
            pattern_slugs @> ARRAY[${query.pattern}]::text[] AND NOT EXISTS (
              SELECT 1 FROM catalog.patterns p WHERE p.slug = ${query.pattern} AND p.version > 0
            )
          ))`);
      }
      if (query.q) {
        conditions.push(Prisma.sql`
          to_tsvector('simple', title || ' ' || statement)
            @@ plainto_tsquery('simple', ${query.q})`);
      }
      const problems = await db.$queryRaw<Summary[]>`
        SELECT id, slug, title, difficulty, source, source_url AS "sourceUrl", tags
        FROM catalog.problems
        WHERE ${Prisma.join(conditions, " AND ")}
        ORDER BY id
        LIMIT ${query.limit + 1}
      `;
      const nextCursor = problems.length > query.limit ? problems[query.limit - 1]?.id : "";
      return { problems: problems.slice(0, query.limit), nextCursor: nextCursor ?? "" };
    },

    async getPublic(id) {
      const row = await db.$transaction(
        (tx) =>
          tx.problem.findFirst({
            where: { id, status: "PUBLISHED" },
            select: {
              ...summarySelect,
              statement: true,
              constraints: true,
              examples: {
                orderBy: { ordinal: "asc" },
                select: { input: true, output: true, explanation: true },
              },
              templates: {
                orderBy: { language: "asc" },
                select: { language: true, code: true },
              },
            },
          }),
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
      if (!row) return null;
      const { statement, constraints, examples, templates, ...summary } = row;
      return { summary, statement, constraints, examples, templates };
    },
  };
}

export async function readCatalogVersion(db: PrismaClient): Promise<string> {
  const generation = await db.catalogGeneration.findUniqueOrThrow({
    where: { id: 1 },
    select: { epoch: true, version: true },
  });
  return `${generation.epoch}:${generation.version}`;
}
