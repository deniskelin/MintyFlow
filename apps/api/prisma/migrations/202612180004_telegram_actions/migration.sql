ALTER TABLE "TelegramDelivery" ADD COLUMN "operationId" UUID;
ALTER TABLE "TelegramDelivery" ADD COLUMN "confirmable" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "TelegramSnooze" (
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "dedupeKey" TEXT NOT NULL,
  "until" CHAR(10) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("userId", "dedupeKey")
);
CREATE INDEX "TelegramSnooze_until_idx" ON "TelegramSnooze" ("until");
