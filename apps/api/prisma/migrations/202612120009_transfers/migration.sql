

ALTER TYPE "OperationKind" ADD VALUE 'TRANSFER_IN';
ALTER TYPE "OperationKind" ADD VALUE 'TRANSFER_OUT';
ALTER TYPE "OperationKind" ADD VALUE 'INTEREST';
ALTER TYPE "OperationKind" ADD VALUE 'FEE';

ALTER TABLE "Operation" ADD COLUMN     "cancelled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "detached" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "group" UUID,
ADD COLUMN     "transfer" TEXT;

CREATE INDEX "Operation_group_idx" ON "Operation"("group");

CREATE UNIQUE INDEX "transfer_unique_side" ON "Operation" ("group",kind) WHERE "group" IS NOT NULL;
