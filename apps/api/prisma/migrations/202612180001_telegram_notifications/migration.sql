ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;

CREATE TABLE "TelegramAccount" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "telegramId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "username" TEXT,
  "firstName" TEXT,
  "linkedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMPTZ(3),
  CONSTRAINT "TelegramAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelegramAccount_userId_key" ON "TelegramAccount"("userId");
CREATE UNIQUE INDEX "TelegramAccount_telegramId_key" ON "TelegramAccount"("telegramId");
ALTER TABLE "TelegramAccount" ADD CONSTRAINT "TelegramAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "TelegramSettings" (
  "userId" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "quietStart" TEXT,
  "quietEnd" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'Europe/Moscow',
  "events" JSONB NOT NULL DEFAULT '{}',
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "TelegramSettings_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "TelegramSettings" ADD CONSTRAINT "TelegramSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "TelegramPortfolioSettings" (
  "userId" UUID NOT NULL,
  "portfolioId" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "events" JSONB NOT NULL DEFAULT '{}',
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "TelegramPortfolioSettings_pkey" PRIMARY KEY ("userId","portfolioId")
);
CREATE INDEX "TelegramPortfolioSettings_portfolioId_idx" ON "TelegramPortfolioSettings"("portfolioId");
ALTER TABLE "TelegramPortfolioSettings" ADD CONSTRAINT "TelegramPortfolioSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TelegramPortfolioSettings" ADD CONSTRAINT "TelegramPortfolioSettings_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "TelegramLinkToken" (
  "tokenHash" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "usedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramLinkToken_pkey" PRIMARY KEY ("tokenHash")
);
CREATE INDEX "TelegramLinkToken_userId_idx" ON "TelegramLinkToken"("userId");
CREATE INDEX "TelegramLinkToken_expiresAt_idx" ON "TelegramLinkToken"("expiresAt");

CREATE TABLE "TelegramLoginRequest" (
  "tokenHash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "userId" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "approvedAt" TIMESTAMPTZ(3),
  "consumedAt" TIMESTAMPTZ(3),
  CONSTRAINT "TelegramLoginRequest_pkey" PRIMARY KEY ("tokenHash")
);
CREATE INDEX "TelegramLoginRequest_expiresAt_idx" ON "TelegramLoginRequest"("expiresAt");

CREATE TABLE "TelegramBotInfo" (
  "id" INTEGER NOT NULL,
  "username" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "TelegramBotInfo_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TelegramDelivery" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "portfolioId" UUID,
  "chatId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMPTZ(3),
  "lockedUntil" TIMESTAMPTZ(3),
  "error" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentAt" TIMESTAMPTZ(3),
  CONSTRAINT "TelegramDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelegramDelivery_dedupeKey_key" ON "TelegramDelivery"("dedupeKey");
CREATE INDEX "TelegramDelivery_status_nextAttemptAt_idx" ON "TelegramDelivery"("status","nextAttemptAt");
CREATE INDEX "TelegramDelivery_userId_idx" ON "TelegramDelivery"("userId");
