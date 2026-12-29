CREATE TABLE "NotificationJob" (
    "portfolioId" UUID NOT NULL,
    "sourceVersion" INTEGER NOT NULL DEFAULT 1,
    "pending" BOOLEAN NOT NULL DEFAULT true,
    "queuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "calculatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "NotificationJob_pkey" PRIMARY KEY ("portfolioId")
);

CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "portfolioId" UUID,
    "cardKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "importance" TEXT NOT NULL,
    "operationId" UUID,
    "accountId" UUID,
    "reason" TEXT,
    "date" CHAR(10),
    "remaining" BIGINT,
    "assigned" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'active',
    "readAt" TIMESTAMPTZ(3),
    "placement" TEXT NOT NULL DEFAULT 'inbox',
    "snoozedUntil" TIMESTAMPTZ(3),
    "saved" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "sourceVersion" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "NotificationEvent" (
    "id" UUID NOT NULL,
    "notificationId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceVersion" INTEGER NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),

    CONSTRAINT "NotificationEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "NotificationJob_pending_queuedAt_idx" ON "NotificationJob"("pending", "queuedAt");

CREATE INDEX "Notification_userId_placement_updatedAt_id_idx" ON "Notification"("userId", "placement", "updatedAt", "id");

CREATE INDEX "Notification_portfolioId_status_idx" ON "Notification"("portfolioId", "status");

CREATE UNIQUE INDEX "Notification_userId_cardKey_key" ON "Notification"("userId", "cardKey");

CREATE UNIQUE INDEX "NotificationEvent_notificationId_version_key" ON "NotificationEvent"("notificationId", "version");

ALTER TABLE "NotificationJob" ADD CONSTRAINT "NotificationJob_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "NotificationEvent" ADD CONSTRAINT "NotificationEvent_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "NotificationJob" ("portfolioId") SELECT id FROM "Portfolio" WHERE NOT archived AND "purgeAt" IS NULL;
