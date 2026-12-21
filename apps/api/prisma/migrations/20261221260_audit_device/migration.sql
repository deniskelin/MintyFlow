-- Старые записи журнала остаются без устройства; забытое устройство сохраняет
-- обезличенный след, пока аккаунт не удалён.
ALTER TABLE "AuditEvent" ADD COLUMN "deviceId" UUID;

CREATE INDEX "AuditEvent_deviceId_createdAt_idx" ON "AuditEvent"("deviceId", "createdAt");

ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE SET NULL ON UPDATE CASCADE;
