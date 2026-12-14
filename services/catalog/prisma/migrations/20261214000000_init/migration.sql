-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "catalog";

-- CreateEnum
CREATE TYPE "catalog"."Difficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "catalog"."ProblemSource" AS ENUM ('LEETCODE', 'GFG', 'HACKERRANK', 'ORIGINAL');

-- CreateEnum
CREATE TYPE "catalog"."ProblemStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "catalog"."TestCaseVisibility" AS ENUM ('PUBLIC', 'HIDDEN');

-- CreateTable
CREATE TABLE "catalog"."problems" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" "catalog"."ProblemSource" NOT NULL,
    "source_problem_id" TEXT NOT NULL,
    "source_url" TEXT NOT NULL,
    "statement" TEXT NOT NULL,
    "constraints" TEXT[],
    "difficulty" "catalog"."Difficulty" NOT NULL,
    "tags" TEXT[],
    "pattern_slugs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "catalog"."ProblemStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "problems_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."problem_examples" (
    "problem_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "input" TEXT NOT NULL,
    "output" TEXT NOT NULL,
    "explanation" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "problem_examples_pkey" PRIMARY KEY ("problem_id","ordinal")
);

-- CreateTable
CREATE TABLE "catalog"."problem_templates" (
    "problem_id" UUID NOT NULL,
    "language" TEXT NOT NULL,
    "code" TEXT NOT NULL,

    CONSTRAINT "problem_templates_pkey" PRIMARY KEY ("problem_id","language")
);

-- CreateTable
CREATE TABLE "catalog"."testcases" (
    "problem_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "visibility" "catalog"."TestCaseVisibility" NOT NULL,
    "input_ref" TEXT NOT NULL,
    "expected_ref" TEXT NOT NULL,
    "input_hash" TEXT NOT NULL,
    "expected_hash" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "weight" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "testcases_pkey" PRIMARY KEY ("problem_id","ordinal")
);

-- CreateTable
CREATE TABLE "catalog"."reference_solutions" (
    "problem_id" UUID NOT NULL,
    "language" TEXT NOT NULL,
    "code_ref" TEXT NOT NULL,
    "validated_at" TIMESTAMP(3),
    "validated_by" UUID,

    CONSTRAINT "reference_solutions_pkey" PRIMARY KEY ("problem_id","language")
);

-- CreateIndex
CREATE UNIQUE INDEX "problems_slug_key" ON "catalog"."problems"("slug");

-- CreateIndex
CREATE INDEX "problems_status_id_idx" ON "catalog"."problems"("status", "id");

-- CreateIndex
CREATE INDEX "problems_status_difficulty_id_idx" ON "catalog"."problems"("status", "difficulty", "id");

-- CreateIndex
CREATE INDEX "problems_status_source_id_idx" ON "catalog"."problems"("status", "source", "id");

-- CreateIndex
CREATE INDEX "problems_tags_idx" ON "catalog"."problems" USING GIN ("tags");

-- CreateIndex
CREATE INDEX "problems_pattern_slugs_idx" ON "catalog"."problems" USING GIN ("pattern_slugs");

-- CreateIndex
CREATE UNIQUE INDEX "problems_source_source_problem_id_key" ON "catalog"."problems"("source", "source_problem_id");

-- AddForeignKey
ALTER TABLE "catalog"."problem_examples" ADD CONSTRAINT "problem_examples_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "catalog"."problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."problem_templates" ADD CONSTRAINT "problem_templates_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "catalog"."problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."testcases" ADD CONSTRAINT "testcases_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "catalog"."problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."reference_solutions" ADD CONSTRAINT "reference_solutions_problem_id_fkey" FOREIGN KEY ("problem_id") REFERENCES "catalog"."problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Use the same expression in the public list query so search can use this index.
CREATE INDEX "problems_search_idx" ON "catalog"."problems"
USING GIN (to_tsvector('simple', "title" || ' ' || "statement"))
WHERE "status" = 'PUBLISHED';
