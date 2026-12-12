ALTER TABLE "Account" ADD COLUMN     "credit" JSONB,
ADD COLUMN     "creditRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "statements" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "Operation" ADD COLUMN     "creditKey" TEXT,
ADD COLUMN     "creditTransfer" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "Operation_portfolioId_creditKey_idx" ON "Operation"("portfolioId", "creditKey");

-- Автоматические планы привязаны к счёту и сроку, история сверок сохраняется на счёте.
