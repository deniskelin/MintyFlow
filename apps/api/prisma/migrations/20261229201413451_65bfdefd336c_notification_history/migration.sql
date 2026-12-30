-- Повтор после отсрочки сбрасывает счётчик ошибок, но сохраняет нумерацию истории.
ALTER TABLE "TelegramDelivery" ADD COLUMN sequence INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "NotificationSettings" ADD COLUMN "historyDays" INTEGER NOT NULL DEFAULT 90 CHECK ("historyDays" IN (30,90,365));

CREATE TABLE "DeliveryAttempt" (
  id UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  channel TEXT NOT NULL,
  "deliveryId" UUID NOT NULL,
  attempt INTEGER NOT NULL,
  "at" TIMESTAMPTZ(3) NOT NULL,
  status TEXT NOT NULL,
  reason TEXT
);
CREATE UNIQUE INDEX "DeliveryAttempt_userId_channel_deliveryId_attempt_key" ON "DeliveryAttempt"("userId",channel,"deliveryId",attempt);
CREATE INDEX "DeliveryAttempt_userId_at_id_idx" ON "DeliveryAttempt"("userId","at",id);
CREATE INDEX "DeliveryAttempt_at_idx" ON "DeliveryAttempt"("at");
