CREATE TABLE "SubscriptionDecision" (
    "portfolioId" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "createdBy" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionDecision_pkey" PRIMARY KEY ("portfolioId","fingerprint")
);

CREATE INDEX "SubscriptionDecision_portfolioId_idx" ON "SubscriptionDecision"("portfolioId");

ALTER TABLE "SubscriptionDecision" ADD CONSTRAINT "SubscriptionDecision_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
