ALTER TABLE "User" ADD COLUMN "onboarded" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Portfolio" (
  "id" UUID PRIMARY KEY,
  "ownerId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL,
  "minimum" BIGINT NOT NULL DEFAULT 0 CHECK ("minimum" >= 0),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "Portfolio_ownerId_idx" ON "Portfolio" ("ownerId");

CREATE TABLE "Category" (
  "id" UUID PRIMARY KEY,
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "normalized" TEXT NOT NULL,
  "archived" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "Category_portfolioId_normalized_key" ON "Category" ("portfolioId", "normalized");
