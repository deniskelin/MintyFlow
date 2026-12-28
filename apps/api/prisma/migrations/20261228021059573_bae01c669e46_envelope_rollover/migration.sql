CREATE TYPE "EnvelopeRollover" AS ENUM ('RETURN','CARRY','CAP');
ALTER TABLE "BudgetEnvelope" ADD COLUMN "rollover" "EnvelopeRollover" NOT NULL DEFAULT 'RETURN', ADD COLUMN "cap" BIGINT;
