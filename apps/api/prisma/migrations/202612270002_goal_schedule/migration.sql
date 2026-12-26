ALTER TABLE "Operation" ADD COLUMN "goalId" UUID;
ALTER TABLE "Operation" ADD CONSTRAINT "Operation_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "PlanGoal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Operation_goalId_idx" ON "Operation"("goalId");
