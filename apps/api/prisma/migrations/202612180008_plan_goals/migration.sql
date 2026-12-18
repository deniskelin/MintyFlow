CREATE TABLE "PlanGoal" (
  "id" UUID PRIMARY KEY,
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "targetAmount" BIGINT NOT NULL CHECK ("targetAmount" > 0),
  "targetDate" CHAR(10) NOT NULL,
  "contributions" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "PlanGoal_portfolioId_createdAt_idx" ON "PlanGoal" ("portfolioId", "createdAt");

CREATE TABLE "PlanGoalAccount" (
  "goalId" UUID NOT NULL REFERENCES "PlanGoal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "accountId" UUID NOT NULL REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("goalId", "accountId")
);
CREATE INDEX "PlanGoalAccount_accountId_idx" ON "PlanGoalAccount" ("accountId");
