CREATE TABLE "catalog"."patterns" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 0,
    "publishedRevision" INTEGER NOT NULL DEFAULT 0,
    "draft" JSONB NOT NULL,
    "draftProblemIds" UUID[],
    "title" TEXT,
    "category" TEXT,
    "difficulty" "catalog"."Difficulty",
    "published" JSONB,

    CONSTRAINT "patterns_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "catalog"."pattern_versions" (
    "patternId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "draftRevision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "problemIds" UUID[],
    "publishedBy" UUID NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pattern_versions_pkey" PRIMARY KEY ("patternId","version")
);
CREATE TABLE "catalog"."pattern_problems" (
    "patternId" UUID NOT NULL,
    "problemId" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "pattern_problems_pkey" PRIMARY KEY ("patternId","problemId")
);
CREATE UNIQUE INDEX "patterns_slug_key" ON "catalog"."patterns"("slug");
CREATE INDEX "patterns_category_difficulty_slug_idx" ON "catalog"."patterns"("category", "difficulty", "slug");
CREATE INDEX "patterns_difficulty_slug_idx" ON "catalog"."patterns"("difficulty", "slug");
CREATE INDEX "pattern_problems_problemId_idx" ON "catalog"."pattern_problems"("problemId");
CREATE UNIQUE INDEX "pattern_problems_patternId_position_key" ON "catalog"."pattern_problems"("patternId", "position");
ALTER TABLE "catalog"."pattern_versions" ADD CONSTRAINT "pattern_versions_patternId_fkey" FOREIGN KEY ("patternId") REFERENCES "catalog"."patterns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "catalog"."pattern_problems" ADD CONSTRAINT "pattern_problems_patternId_fkey" FOREIGN KEY ("patternId") REFERENCES "catalog"."patterns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "catalog"."pattern_problems" ADD CONSTRAINT "pattern_problems_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "catalog"."problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;
