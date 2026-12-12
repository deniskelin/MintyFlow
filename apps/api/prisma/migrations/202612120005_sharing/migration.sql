CREATE TYPE "MemberRole" AS ENUM ('MANAGER', 'VIEWER');

CREATE TABLE "Membership" (
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" "MemberRole" NOT NULL,
  PRIMARY KEY ("portfolioId", "userId")
);
CREATE INDEX "Membership_userId_idx" ON "Membership" ("userId");

CREATE TABLE "Invitation" (
  "tokenHash" TEXT PRIMARY KEY,
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" "MemberRole" NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "Invitation_portfolioId_idx" ON "Invitation" ("portfolioId");
CREATE INDEX "Invitation_expiresAt_idx" ON "Invitation" ("expiresAt");
