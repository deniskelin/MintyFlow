CREATE TYPE "UserKind" AS ENUM ('USER', 'DEMO');

ALTER TABLE "User" ADD COLUMN "kind" "UserKind" NOT NULL DEFAULT 'USER';

CREATE TABLE "DemoCabinet" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sourceUserId" UUID,
    "tokenHash" TEXT NOT NULL,
    "fixture" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DemoCabinet_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DemoCabinet_userId_key" ON "DemoCabinet"("userId");
CREATE UNIQUE INDEX "DemoCabinet_tokenHash_key" ON "DemoCabinet"("tokenHash");
CREATE INDEX "DemoCabinet_expiresAt_idx" ON "DemoCabinet"("expiresAt");
CREATE INDEX "DemoCabinet_sourceUserId_idx" ON "DemoCabinet"("sourceUserId");

ALTER TABLE "DemoCabinet" ADD CONSTRAINT "DemoCabinet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DemoCabinet" ADD CONSTRAINT "DemoCabinet_sourceUserId_fkey" FOREIGN KEY ("sourceUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
