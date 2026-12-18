CREATE TABLE "PlanSnapshot" (
  "id" UUID PRIMARY KEY,
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "authorId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "asOf" CHAR(10) NOT NULL,
  "through" CHAR(10) NOT NULL,
  "plan" JSONB NOT NULL,
  "forecast" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PlanSnapshot_portfolioId_createdAt_idx" ON "PlanSnapshot" ("portfolioId", "createdAt");
CREATE INDEX "PlanSnapshot_authorId_idx" ON "PlanSnapshot" ("authorId");
