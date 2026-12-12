ALTER TABLE "User" ADD COLUMN     "selection" UUID[] DEFAULT ARRAY[]::UUID[];

ALTER TABLE "Portfolio" ADD COLUMN     "archived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "purgeAt" TIMESTAMPTZ(3);

CREATE INDEX "Portfolio_purgeAt_idx" ON "Portfolio"("purgeAt");

UPDATE "User" SET "selection" = '{}' WHERE "selection" IS NULL;
