CREATE TYPE "DataArchiveJobKind" AS ENUM ('EXPORT', 'IMPORT');
CREATE TYPE "DataArchiveJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'READY', 'AWAITING_CONFIRM', 'APPLYING', 'SUCCEEDED', 'PARTIAL', 'CONFLICT', 'FAILED', 'CANCELLED', 'EXPIRED', 'INTERRUPTED');
CREATE TYPE "DataArchiveItemKind" AS ENUM ('PORTFOLIO', 'PROFILE');
CREATE TYPE "DataArchiveItemState" AS ENUM ('PENDING', 'RUNNING', 'APPLIED', 'SKIPPED', 'CONFLICT', 'FAILED');

CREATE TABLE "DataArchiveJob" (
  "id" UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind" "DataArchiveJobKind" NOT NULL,
  "status" "DataArchiveJobStatus" NOT NULL,
  "formatVersion" INTEGER NOT NULL DEFAULT 1,
  "archiveSha256" TEXT,
  "archivePath" TEXT,
  "stagingPath" TEXT,
  "fileName" TEXT,
  "fileSize" BIGINT,
  "operationPeriod" JSONB,
  "params" JSONB,
  "preview" JSONB,
  "previewTokenHash" TEXT,
  "previewExpiresAt" TIMESTAMPTZ(3),
  "decisions" JSONB,
  "result" JSONB,
  "errorCode" TEXT,
  "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
  "leaseOwner" TEXT,
  "leaseUntil" TIMESTAMPTZ(3),
  "expiresAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "DataArchiveJob_userId_kind_createdAt_idx" ON "DataArchiveJob" ("userId", "kind", "createdAt");
CREATE INDEX "DataArchiveJob_status_updatedAt_idx" ON "DataArchiveJob" ("status", "updatedAt");
CREATE INDEX "DataArchiveJob_expiresAt_idx" ON "DataArchiveJob" ("expiresAt");

CREATE TABLE "DataArchiveItem" (
  "id" UUID PRIMARY KEY,
  "jobId" UUID NOT NULL REFERENCES "DataArchiveJob"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "targetKey" TEXT NOT NULL,
  "kind" "DataArchiveItemKind" NOT NULL,
  "portfolioId" UUID,
  "state" "DataArchiveItemState" NOT NULL DEFAULT 'PENDING',
  "attemptNo" INTEGER NOT NULL DEFAULT 0,
  "idempotencyKey" TEXT,
  "bodyHash" TEXT,
  "expectedHash" TEXT,
  "result" JSONB,
  "errorCode" TEXT,
  "leaseUntil" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE UNIQUE INDEX "DataArchiveItem_jobId_targetKey_key" ON "DataArchiveItem" ("jobId", "targetKey");
CREATE INDEX "DataArchiveItem_jobId_state_idx" ON "DataArchiveItem" ("jobId", "state");
