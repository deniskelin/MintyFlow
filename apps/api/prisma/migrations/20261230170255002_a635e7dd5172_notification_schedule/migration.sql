ALTER TABLE "NotificationSettings" ADD COLUMN "schedule" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "ChannelDelivery" ADD COLUMN "stage" JSONB;
