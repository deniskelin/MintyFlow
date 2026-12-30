-- AlterTable
ALTER TABLE "User" ADD COLUMN     "pushTestedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "EmailBinding" (
    "userId" UUID NOT NULL,
    "verifiedId" UUID,
    "pendingId" UUID,
    "hash" TEXT,
    "expires" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "requestedAt" TIMESTAMPTZ(3),
    "testedAt" TIMESTAMPTZ(3),
    "verifiedAt" TIMESTAMPTZ(3),

    CONSTRAINT "EmailBinding_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "EmailReservation" (
    "deliveryId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "day" TEXT NOT NULL,

    CONSTRAINT "EmailReservation_pkey" PRIMARY KEY ("deliveryId")
);

-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "fingerprint" TEXT,
    "material" TEXT,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "state" TEXT NOT NULL DEFAULT 'active',
    "connectedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelDelivery" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "notificationId" UUID NOT NULL,
    "cardId" UUID,
    "userId" UUID NOT NULL,
    "portfolioId" UUID,
    "type" TEXT NOT NULL,
    "signal" JSONB,
    "channel" TEXT NOT NULL,
    "bindingId" UUID NOT NULL,
    "bindingVersion" INTEGER NOT NULL,
    "sourceVersion" INTEGER NOT NULL,
    "eventVersion" INTEGER NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "runAt" TIMESTAMPTZ(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "claimed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ChannelDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmailReservation_day_idx" ON "EmailReservation"("day");

-- CreateIndex
CREATE UNIQUE INDEX "EmailReservation_userId_scope_type_day_key" ON "EmailReservation"("userId", "scope", "type", "day");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_fingerprint_key" ON "PushSubscription"("fingerprint");

-- CreateIndex
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

-- CreateIndex
CREATE INDEX "PushSubscription_sessionId_idx" ON "PushSubscription"("sessionId");

-- CreateIndex
CREATE INDEX "ChannelDelivery_state_runAt_idx" ON "ChannelDelivery"("state", "runAt");

-- CreateIndex
CREATE INDEX "ChannelDelivery_userId_idx" ON "ChannelDelivery"("userId");

-- CreateIndex
CREATE INDEX "ChannelDelivery_cardId_idx" ON "ChannelDelivery"("cardId");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelDelivery_notificationId_eventVersion_channel_binding_key" ON "ChannelDelivery"("notificationId", "eventVersion", "channel", "bindingId");

-- AddForeignKey
ALTER TABLE "EmailBinding" ADD CONSTRAINT "EmailBinding_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailReservation" ADD CONSTRAINT "EmailReservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelDelivery" ADD CONSTRAINT "ChannelDelivery_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelDelivery" ADD CONSTRAINT "ChannelDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Привязка действительна только до первой смены адреса, даже при возврате прежнего.
CREATE FUNCTION clear_email_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "EmailBinding" WHERE "userId" = NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER email_changed AFTER UPDATE OF email ON "User"
FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email) EXECUTE FUNCTION clear_email_binding();

-- Фиксируем адресатов вместе с новым событием. История до миграции не сканируется.
CREATE FUNCTION enqueue_channels(card uuid, revision integer, occurred timestamptz) RETURNS void LANGUAGE sql AS $$
 INSERT INTO "ChannelDelivery" ("cardId","userId","portfolioId",type,"notificationId","eventVersion","sourceVersion",channel,"bindingId","bindingVersion","occurredAt","runAt")
 SELECT n.id,n."userId",n."portfolioId",n.type,n.id, revision,n."sourceVersion",b.channel,b.id,b.version,occurred,occurred
 FROM "Notification" n
 JOIN "User" u ON u.id=n."userId" AND u.status='ACTIVE'
 CROSS JOIN LATERAL (
   SELECT 'email' AS channel,e."verifiedId" AS id,1 AS version FROM "EmailBinding" e
   WHERE e."userId"=u.id AND e."verifiedId" IS NOT NULL AND e."verifiedAt"<=occurred
   UNION ALL
   SELECT 'push',p.id,p.version FROM "PushSubscription" p
   WHERE p."userId"=u.id AND p.state='active' AND p."connectedAt"<=occurred
 ) b
 WHERE n.id=card AND n.version=revision AND n.status IN ('active','informational')
 AND n.placement='inbox' AND occurred BETWEEN now()-interval '24 hours' AND now()+interval '1 minute'
 ON CONFLICT DO NOTHING
$$;
CREATE FUNCTION queue_notification_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM enqueue_channels(NEW."notificationId",NEW.version,NEW."occurredAt");
  RETURN NEW;
END $$;
CREATE TRIGGER notification_channels AFTER INSERT ON "NotificationEvent"
FOR EACH ROW EXECUTE FUNCTION queue_notification_event();

-- Позднее включение канала не оживляет события, возникшие до подписки.
-- Точные правила типа, портфеля и расписания проверяет обработчик перед отправкой.
CREATE FUNCTION require_channel_opt_in() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "NotificationSettings" s, LATERAL jsonb_array_elements(s.preferences) p
    WHERE s."userId"=NEW."userId" AND p->'scope'=jsonb_build_object('channel',NEW.channel)
      AND (p->'values'->>'enabled'='true' OR p->'values'->>'mode'='immediate')
      AND p->'values'->>'enabled' IS DISTINCT FROM 'false'
      AND p->'values'->>'mode' IS DISTINCT FROM 'off'
  ) THEN RETURN NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER channel_opt_in BEFORE INSERT ON "ChannelDelivery"
FOR EACH ROW EXECUTE FUNCTION require_channel_opt_in();
