-- CreateTable
CREATE TABLE "catalog"."catalog_drafts" (
    "id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "publishedVersion" INTEGER NOT NULL DEFAULT 0,
    "publishedRevision" INTEGER NOT NULL DEFAULT 0,
    "content" JSONB NOT NULL,
    "testcases" JSONB NOT NULL DEFAULT '[]',
    "solutions" JSONB NOT NULL DEFAULT '[]',
    "updatedBy" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "catalog_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."catalog_versions" (
    "problemId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "publishedBy" UUID,
    "publishedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "catalog_versions_pkey" PRIMARY KEY ("problemId","version")
);

-- CreateTable
CREATE TABLE "catalog"."catalog_outbox" (
    "id" UUID NOT NULL,
    "problemId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "subject" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "actorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),

    CONSTRAINT "catalog_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "catalog_outbox_deliveredAt_createdAt_id_idx" ON "catalog"."catalog_outbox"("deliveredAt", "createdAt", "id");

-- Adopt existing catalog rows without changing their IDs, public projection, or versions.
INSERT INTO "catalog"."catalog_drafts"
    ("id", "publishedVersion", "publishedRevision", "content", "testcases", "solutions", "updatedAt")
SELECT p.id,
    CASE WHEN p.status = 'PUBLISHED' THEN p.version ELSE 0 END,
    CASE WHEN p.status = 'PUBLISHED' THEN 1 ELSE 0 END,
    jsonb_build_object(
        'slug', p.slug,
        'title', p.title,
        'source', p.source,
        'sourceProblemId', p.source_problem_id,
        'sourceUrl', p.source_url,
        'difficulty', p.difficulty,
        'tags', coalesce(p.tags, ARRAY[]::text[]),
        'patternSlugs', coalesce(p.pattern_slugs, ARRAY[]::text[]),
        'statement', p.statement,
        'constraints', coalesce(p.constraints, ARRAY[]::text[]),
        'examples', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'input', e.input, 'output', e.output, 'explanation', e.explanation
        ) ORDER BY e.ordinal)
        FROM "catalog"."problem_examples" e WHERE e.problem_id = p.id), '[]'::jsonb),
        'templates', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'language', t.language, 'code', t.code
        ) ORDER BY t.language)
        FROM "catalog"."problem_templates" t WHERE t.problem_id = p.id), '[]'::jsonb)
    ),
    coalesce((SELECT jsonb_agg(jsonb_build_object(
        'ordinal', t.ordinal, 'visibility', t.visibility, 'inputRef', t.input_ref,
        'expectedRef', t.expected_ref, 'inputHash', t.input_hash, 'expectedHash', t.expected_hash,
        'sizeBytes', t.size_bytes, 'weight', t.weight
    ) ORDER BY t.ordinal)
    FROM "catalog"."testcases" t WHERE t.problem_id = p.id), '[]'::jsonb),
    coalesce((SELECT jsonb_agg(jsonb_build_object('language', s.language, 'codeRef', s.code_ref)
        ORDER BY s.language)
    FROM "catalog"."reference_solutions" s WHERE s.problem_id = p.id), '[]'::jsonb),
    CURRENT_TIMESTAMP
FROM "catalog"."problems" p;

INSERT INTO "catalog"."catalog_versions" ("problemId", "version", "revision", "snapshot", "publishedAt")
SELECT id, "publishedVersion", revision,
    jsonb_build_object('content', content, 'testcases', testcases, 'solutions', solutions), NULL
FROM "catalog"."catalog_drafts"
WHERE "publishedRevision" > 0;
