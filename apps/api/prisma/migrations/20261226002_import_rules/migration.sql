CREATE TYPE "ImportRuleKind" AS ENUM ('INCOME', 'EXPENSE');

CREATE TABLE "ImportRule" (
    "id" UUID NOT NULL,
    "portfolioId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "kind" "ImportRuleKind" NOT NULL,
    "accountId" UUID,
    "description" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "categoryId" UUID,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ImportRule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ImportRule_portfolioId_position_key" ON "ImportRule"("portfolioId", "position");
CREATE INDEX "ImportRule_portfolioId_idx" ON "ImportRule"("portfolioId");
CREATE INDEX "ImportRule_categoryId_idx" ON "ImportRule"("categoryId");
CREATE INDEX "ImportRule_accountId_idx" ON "ImportRule"("accountId");

ALTER TABLE "ImportRule" ADD CONSTRAINT "ImportRule_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ImportRule" ADD CONSTRAINT "ImportRule_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ImportRule" ADD CONSTRAINT "ImportRule_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;
