CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'BLOCKED');
CREATE TYPE "BotState" AS ENUM ('UNKNOWN', 'OK', 'BLOCKED', 'FAILED');
CREATE TYPE "AuditResult" AS ENUM ('SUCCESS', 'FAILED', 'DENIED');

ALTER TABLE "User"
  ADD COLUMN "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "blockedAt" TIMESTAMPTZ(3),
  ADD COLUMN "blockedBy" UUID,
  ADD COLUMN "blockReason" TEXT;

ALTER TABLE "TelegramAccount"
  ADD COLUMN "botState" "BotState" NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "lastBotError" TEXT,
  ADD COLUMN "lastBotCheckAt" TIMESTAMPTZ(3);

CREATE TABLE "AuditEvent" (
    "id" BIGSERIAL NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" UUID,
    "category" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetUserId" UUID,
    "portfolioIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "entityId" TEXT,
    "result" "AuditResult" NOT NULL DEFAULT 'SUCCESS',
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AuditEvent_actorId_createdAt_idx" ON "AuditEvent"("actorId", "createdAt");
CREATE INDEX "AuditEvent_targetUserId_createdAt_idx" ON "AuditEvent"("targetUserId", "createdAt");
CREATE INDEX "AuditEvent_category_createdAt_idx" ON "AuditEvent"("category", "createdAt");
CREATE INDEX "AuditEvent_createdAt_idx" ON "AuditEvent"("createdAt");
