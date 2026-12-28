CREATE TABLE "ImportProfile" (
  "id" UUID PRIMARY KEY,
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "accountId" UUID REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "settings" JSONB NOT NULL
);
CREATE INDEX "ImportProfile_portfolioId_idx" ON "ImportProfile"("portfolioId");
