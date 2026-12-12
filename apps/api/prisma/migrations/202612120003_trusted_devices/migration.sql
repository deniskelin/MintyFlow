ALTER TABLE "Session"
  ADD COLUMN "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "deviceHash" TEXT,
  ADD COLUMN "deviceName" TEXT,
  ADD COLUMN "pinHash" TEXT,
  ADD COLUMN "pinFailures" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "idleMinutes" INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN "trustedUntil" TIMESTAMPTZ(3),
  ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "Session_id_key" ON "Session" ("id");
CREATE UNIQUE INDEX "Session_deviceHash_key" ON "Session" ("deviceHash");
