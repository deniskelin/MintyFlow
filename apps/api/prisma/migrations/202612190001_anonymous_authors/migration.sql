-- Автор записи сохраняется после удаления аккаунта как обезличенная ссылка (NULL).
ALTER TABLE "Operation" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "Operation" DROP CONSTRAINT "Operation_authorId_fkey";
ALTER TABLE "Operation" ADD CONSTRAINT "Operation_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Payment" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_authorId_fkey";
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "RecurringSeries" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "RecurringSeries" DROP CONSTRAINT "RecurringSeries_authorId_fkey";
ALTER TABLE "RecurringSeries" ADD CONSTRAINT "RecurringSeries_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "OperationChange" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "OperationChange" DROP CONSTRAINT "OperationChange_authorId_fkey";
ALTER TABLE "OperationChange" ADD CONSTRAINT "OperationChange_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PlanSnapshot" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "PlanSnapshot" DROP CONSTRAINT "PlanSnapshot_authorId_fkey";
ALTER TABLE "PlanSnapshot" ADD CONSTRAINT "PlanSnapshot_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PlanScenario" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "PlanScenario" DROP CONSTRAINT "PlanScenario_authorId_fkey";
ALTER TABLE "PlanScenario" ADD CONSTRAINT "PlanScenario_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
