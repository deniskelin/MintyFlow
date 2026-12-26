-- CreateTable
CREATE TABLE "FamilyPledge" (
    "id" UUID NOT NULL,
    "portfolioId" UUID NOT NULL,
    "month" CHAR(7) NOT NULL,
    "userId" UUID,
    "promisedAmount" BIGINT NOT NULL,
    "dueDate" CHAR(10),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FamilyPledge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FamilyContributionLink" (
    "id" UUID NOT NULL,
    "pledgeId" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "beneficiaryId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FamilyContributionLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FamilyPledge_portfolioId_month_idx" ON "FamilyPledge"("portfolioId", "month");

-- CreateIndex
CREATE INDEX "FamilyPledge_userId_idx" ON "FamilyPledge"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "FamilyPledge_portfolioId_month_userId_key" ON "FamilyPledge"("portfolioId", "month", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "FamilyContributionLink_operationId_key" ON "FamilyContributionLink"("operationId");

-- CreateIndex
CREATE INDEX "FamilyContributionLink_pledgeId_idx" ON "FamilyContributionLink"("pledgeId");

-- CreateIndex
CREATE INDEX "FamilyContributionLink_beneficiaryId_idx" ON "FamilyContributionLink"("beneficiaryId");

-- AddForeignKey
ALTER TABLE "FamilyPledge" ADD CONSTRAINT "FamilyPledge_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyPledge" ADD CONSTRAINT "FamilyPledge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyContributionLink" ADD CONSTRAINT "FamilyContributionLink_pledgeId_fkey" FOREIGN KEY ("pledgeId") REFERENCES "FamilyPledge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyContributionLink" ADD CONSTRAINT "FamilyContributionLink_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "Operation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FamilyContributionLink" ADD CONSTRAINT "FamilyContributionLink_beneficiaryId_fkey" FOREIGN KEY ("beneficiaryId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
