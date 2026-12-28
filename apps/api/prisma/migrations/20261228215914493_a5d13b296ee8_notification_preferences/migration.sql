CREATE TABLE "NotificationSettings" (
  "userId" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0,
  "preferences" JSONB NOT NULL DEFAULT '[]',
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "NotificationSettings_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "NotificationSettings_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
