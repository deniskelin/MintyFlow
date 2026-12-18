ALTER TABLE "User" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Europe/Moscow';

UPDATE "User" AS u
SET "timezone" = ts."timezone"
FROM "TelegramSettings" AS ts
WHERE ts."userId" = u."id" AND ts."timezone" <> 'Europe/Moscow';

ALTER TABLE "TelegramSettings" DROP COLUMN "timezone";
