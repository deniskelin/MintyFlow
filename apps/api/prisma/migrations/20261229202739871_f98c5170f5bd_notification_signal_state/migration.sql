CREATE TABLE "NotificationSignalState" (
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  channel TEXT NOT NULL,
  state JSONB NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY ("portfolioId", "userId", channel)
);
CREATE INDEX "NotificationSignalState_userId_idx" ON "NotificationSignalState"("userId");
ALTER TABLE "Notification" ADD COLUMN signal JSONB;
