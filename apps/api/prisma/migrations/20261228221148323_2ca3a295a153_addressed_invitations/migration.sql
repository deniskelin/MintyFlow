ALTER TABLE "Invitation"
  ADD COLUMN "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "recipientId" UUID,
  ADD CONSTRAINT "Invitation_recipientId_fkey" FOREIGN KEY ("recipientId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Invitation_id_key" ON "Invitation"("id");
CREATE INDEX "Invitation_recipientId_idx" ON "Invitation"("recipientId");
