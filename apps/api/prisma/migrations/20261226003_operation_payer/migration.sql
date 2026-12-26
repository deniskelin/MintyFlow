ALTER TABLE "Operation" ADD COLUMN     "payerId" UUID;

CREATE INDEX "Operation_payerId_idx" ON "Operation"("payerId");

ALTER TABLE "Operation" ADD CONSTRAINT "Operation_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
