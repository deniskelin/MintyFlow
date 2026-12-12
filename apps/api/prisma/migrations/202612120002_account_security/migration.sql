ALTER TABLE "User" ADD COLUMN "totpSecret" TEXT, ADD COLUMN "lastTotpStep" INTEGER;

CREATE TABLE "Passkey" (
  "id" TEXT PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "rpId" TEXT NOT NULL,
  "publicKey" TEXT NOT NULL,
  "counter" BIGINT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "Passkey_userId_idx" ON "Passkey" ("userId");

CREATE TABLE "BackupCode" (
  "tokenHash" TEXT PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "BackupCode_userId_idx" ON "BackupCode" ("userId");

CREATE TABLE "PasswordReset" (
  "userId" UUID PRIMARY KEY REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE UNIQUE INDEX "PasswordReset_tokenHash_key" ON "PasswordReset" ("tokenHash");
