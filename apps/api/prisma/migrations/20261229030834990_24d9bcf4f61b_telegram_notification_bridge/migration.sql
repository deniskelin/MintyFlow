ALTER TABLE "NotificationSettings" ADD COLUMN IF NOT EXISTS "telegramImported" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TelegramDelivery" ADD COLUMN IF NOT EXISTS "reservation" UUID;

CREATE UNIQUE INDEX IF NOT EXISTS "TelegramDelivery_reservation_key" ON "TelegramDelivery"("reservation");

-- Старый демон мог успеть передать сообщение без подтверждения результата.
UPDATE "TelegramDelivery" SET status = 'UNKNOWN', error = 'Результат отправки неизвестен', "lockedUntil" = NULL
WHERE status = 'SENDING' AND reservation IS NULL;
