ALTER TABLE "NotificationEvent" ADD COLUMN "externalManaged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ChannelDelivery" ADD COLUMN reservation UUID;
CREATE UNIQUE INDEX "ChannelDelivery_reservation_key" ON "ChannelDelivery"(reservation);
-- Храним решение и при отключённом центре, чтобы поздняя подписка не повторяла старое событие.
CREATE TABLE "ExternalEpisode" (
  id UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  type TEXT NOT NULL,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "ExternalEpisode_occurredAt_idx" ON "ExternalEpisode"("occurredAt");
CREATE INDEX "ExternalEpisode_userId_idx" ON "ExternalEpisode"("userId");

CREATE TABLE "ChannelIssue" (
  "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  channel TEXT NOT NULL,
  episode UUID NOT NULL,
  PRIMARY KEY ("userId",channel)
);

-- Новые источники рассчитывают подписки независимо от карточки. Старые писатели сохраняют прежний путь.
CREATE OR REPLACE FUNCTION queue_notification_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW."externalManaged" THEN
    PERFORM enqueue_channels(NEW."notificationId",NEW.version,NEW."occurredAt");
  END IF;
  RETURN NEW;
END $$;
