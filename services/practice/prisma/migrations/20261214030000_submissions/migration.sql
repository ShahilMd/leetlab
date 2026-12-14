-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "practice";

-- CreateEnum
CREATE TYPE "practice"."SubmissionKind" AS ENUM ('RUN', 'SUBMIT');

-- CreateEnum
CREATE TYPE "practice"."SubmissionStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "practice"."submissions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "problemId" UUID NOT NULL,
    "kind" "practice"."SubmissionKind" NOT NULL,
    "status" "practice"."SubmissionStatus" NOT NULL DEFAULT 'QUEUED',
    "language" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "stdin" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "verdict" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "practice"."execution_outbox" (
    "submissionId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),

    CONSTRAINT "execution_outbox_pkey" PRIMARY KEY ("submissionId")
);

-- CreateIndex
CREATE INDEX "submissions_userId_kind_createdAt_idx" ON "practice"."submissions"("userId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "submissions_userId_status_idx" ON "practice"."submissions"("userId", "status");

-- CreateIndex
CREATE INDEX "submissions_userId_problemId_createdAt_id_idx" ON "practice"."submissions"("userId", "problemId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "submissions_userId_idempotencyKey_key" ON "practice"."submissions"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "execution_outbox_deliveredAt_createdAt_submissionId_idx" ON "practice"."execution_outbox"("deliveredAt", "createdAt", "submissionId");

-- AddForeignKey
ALTER TABLE "practice"."execution_outbox" ADD CONSTRAINT "execution_outbox_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "practice"."submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
