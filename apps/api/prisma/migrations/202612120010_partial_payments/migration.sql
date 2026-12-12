ALTER TYPE "OperationKind" ADD VALUE 'REFUND';

ALTER TABLE "Operation" ADD COLUMN     "sourceId" UUID;

ALTER TABLE "Payment" ADD COLUMN     "batch" UUID;

CREATE INDEX "Operation_sourceId_idx" ON "Operation"("sourceId");

ALTER TABLE "Operation" ADD CONSTRAINT "Operation_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Operation"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Payment_operation_batch" ON "Payment"("operationId", "batch") WHERE "batch" IS NOT NULL;
