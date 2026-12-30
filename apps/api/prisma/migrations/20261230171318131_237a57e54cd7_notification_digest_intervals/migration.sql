CREATE TABLE "NotificationDigestInterval" (
  "id" UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "frequency" TEXT NOT NULL,
  "date" CHAR(10) NOT NULL,
  "from" CHAR(10) NOT NULL,
  "scheduledAt" TIMESTAMPTZ(3) NOT NULL,
  "nextAt" TIMESTAMPTZ(3) NOT NULL,
  "snapshot" JSONB NOT NULL
);
CREATE UNIQUE INDEX "NotificationDigestInterval_userId_frequency_date_key"
  ON "NotificationDigestInterval" ("userId", "frequency", "date");
CREATE INDEX "NotificationDigestInterval_scheduledAt_idx" ON "NotificationDigestInterval" ("scheduledAt");
