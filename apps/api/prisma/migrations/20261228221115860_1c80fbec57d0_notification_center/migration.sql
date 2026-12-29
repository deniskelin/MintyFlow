CREATE TABLE "NotificationSnapshot" (
    "id" UUID PRIMARY KEY,
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "filter" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "NotificationSnapshot_createdAt_idx" ON "NotificationSnapshot" ("createdAt");

CREATE TABLE "NotificationCommand" (
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "requestId" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("userId", "requestId")
);
CREATE INDEX "NotificationCommand_createdAt_idx" ON "NotificationCommand" ("createdAt");
CREATE INDEX "Notification_placement_snoozedUntil_idx" ON "Notification" ("placement", "snoozedUntil");
CREATE INDEX "Notification_status_updatedAt_idx" ON "Notification" ("status", "updatedAt");
