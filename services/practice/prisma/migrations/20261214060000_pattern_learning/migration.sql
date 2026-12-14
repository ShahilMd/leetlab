CREATE TABLE "practice"."pattern_learning" (
    "userId" UUID NOT NULL,
    "patternId" UUID NOT NULL,
    "viewedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "pattern_learning_pkey" PRIMARY KEY ("userId", "patternId")
);
CREATE INDEX "pattern_learning_userId_completedAt_idx" ON "practice"."pattern_learning"("userId", "completedAt");
