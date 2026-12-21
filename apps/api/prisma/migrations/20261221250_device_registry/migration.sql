-- Постоянное устройство отделено от сессии. При выкатке все старые сеансы
-- отзываются, а старые доверия и PIN не переносятся на новую модель.
CREATE TABLE "Device" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "clientHash" TEXT NOT NULL,
    "name" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'Other',
    "browser" TEXT NOT NULL DEFAULT 'Other',
    "lastIp" TEXT,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "forgottenAt" TIMESTAMPTZ(3),
    "pinHash" TEXT,
    "pinFailures" INTEGER NOT NULL DEFAULT 0,
    "idleMinutes" INTEGER NOT NULL DEFAULT 240,
    "trustedUntil" TIMESTAMPTZ(3),
    "trustedHash" TEXT,
    "trustedIssuedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Device_clientHash_key" ON "Device"("clientHash");
CREATE UNIQUE INDEX "Device_trustedHash_key" ON "Device"("trustedHash");
CREATE INDEX "Device_userId_idx" ON "Device"("userId");
CREATE INDEX "Device_trustedUntil_idx" ON "Device"("trustedUntil");

ALTER TABLE "Device" ADD CONSTRAINT "Device_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DELETE FROM "Session";

ALTER TABLE "Session"
  DROP COLUMN "deviceHash",
  DROP COLUMN "deviceName",
  DROP COLUMN "pinHash",
  DROP COLUMN "pinFailures",
  DROP COLUMN "idleMinutes",
  DROP COLUMN "trustedUntil",
  DROP COLUMN "deviceIssuedAt",
  ADD COLUMN "deviceId" UUID NOT NULL;

CREATE INDEX "Session_deviceId_idx" ON "Session"("deviceId");

ALTER TABLE "Session" ADD CONSTRAINT "Session_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;
