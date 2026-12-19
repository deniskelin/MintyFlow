ALTER TABLE "Operation" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "SyncCommand" (
  "userId" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "bodyHash" TEXT NOT NULL,
  "response" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SyncCommand_pkey" PRIMARY KEY ("userId", "key")
);

CREATE OR REPLACE FUNCTION "mintyflow_bump_operation_revision"() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME = 'Operation' THEN
    NEW."revision" := COALESCE(OLD."revision", 0) + 1;
    RETURN NEW;
  END IF;
  UPDATE "Operation"
    SET "revision" = "revision" + 1
    WHERE id = COALESCE(NEW."operationId", OLD."operationId");
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Operation_revision_bump"
  BEFORE UPDATE ON "Operation"
  FOR EACH ROW EXECUTE FUNCTION "mintyflow_bump_operation_revision"();

CREATE TRIGGER "Payment_revision_bump"
  AFTER INSERT OR UPDATE OR DELETE ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION "mintyflow_bump_operation_revision"();

CREATE TRIGGER "CategorySplit_revision_bump"
  AFTER INSERT OR UPDATE OR DELETE ON "CategorySplit"
  FOR EACH ROW EXECUTE FUNCTION "mintyflow_bump_operation_revision"();
