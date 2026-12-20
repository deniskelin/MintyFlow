CREATE TABLE "LoanPlan" (
  "accountId" UUID PRIMARY KEY REFERENCES "Account"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "sourceId" UUID NOT NULL,
  "through" CHAR(10) NOT NULL,
  "revision" INTEGER NOT NULL,
  "rows" JSONB NOT NULL,
  "terms" JSONB NOT NULL
);
CREATE INDEX "LoanPlan_through_idx" ON "LoanPlan"("through");
CREATE TABLE "LoanRevision" (
  "accountId" UUID NOT NULL REFERENCES "LoanPlan"("accountId") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" INTEGER NOT NULL,
  "sourceId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "rows" JSONB NOT NULL,
  "terms" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  PRIMARY KEY ("accountId","revision")
);
