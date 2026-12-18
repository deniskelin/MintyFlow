CREATE TABLE "BudgetEnvelope" (
  "id" UUID PRIMARY KEY,
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "categoryId" UUID NOT NULL REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "month" CHAR(7) NOT NULL,
  "amount" BIGINT NOT NULL CHECK ("amount" > 0),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE UNIQUE INDEX "BudgetEnvelope_portfolioId_categoryId_month_key" ON "BudgetEnvelope" ("portfolioId", "categoryId", "month");
CREATE INDEX "BudgetEnvelope_portfolioId_month_idx" ON "BudgetEnvelope" ("portfolioId", "month");
CREATE INDEX "BudgetEnvelope_categoryId_idx" ON "BudgetEnvelope" ("categoryId");
