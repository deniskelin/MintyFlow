-- Очищаем возможные осиротевшие записи перед включением внешних ключей.
DELETE FROM "TelegramDelivery" d
WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = d."userId");
DELETE FROM "TelegramLinkToken" t
WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = t."userId");
DELETE FROM "TelegramLoginRequest" r
WHERE r."userId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = r."userId");

ALTER TABLE "TelegramDelivery"
  ADD CONSTRAINT "TelegramDelivery_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TelegramLinkToken"
  ADD CONSTRAINT "TelegramLinkToken_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TelegramLoginRequest"
  ADD CONSTRAINT "TelegramLoginRequest_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
