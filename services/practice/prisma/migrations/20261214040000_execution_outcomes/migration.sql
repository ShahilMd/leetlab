ALTER TABLE "practice"."submissions"
ADD COLUMN "delivery" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "results" JSONB NOT NULL DEFAULT '[]';

CREATE TABLE "practice"."solved_problems" (
    "userId" UUID NOT NULL,
    "problemId" UUID NOT NULL,
    "firstSolvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "solved_problems_pkey" PRIMARY KEY ("userId", "problemId")
);
