

ALTER TYPE "OperationKind" ADD VALUE 'ADJUST_UP';
ALTER TYPE "OperationKind" ADD VALUE 'ADJUST_DOWN';

ALTER TABLE "Account" ADD COLUMN     "archivedOn" CHAR(10);

ALTER TABLE "Operation" ADD COLUMN     "purgeAt" TIMESTAMPTZ(3),
ADD COLUMN     "trashId" UUID;

CREATE TABLE "OperationChange" (
    "id" BIGSERIAL NOT NULL,
    "operationId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "previous" JSONB NOT NULL,
    "current" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OperationChange_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OperationChange_operationId_id_idx" ON "OperationChange"("operationId", "id");

CREATE INDEX "Operation_purgeAt_idx" ON "Operation"("purgeAt");

CREATE INDEX "Operation_trashId_idx" ON "Operation"("trashId");

ALTER TABLE "OperationChange" ADD CONSTRAINT "OperationChange_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "Operation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OperationChange" ADD CONSTRAINT "OperationChange_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Operation" ADD CONSTRAINT "Operation_trash_pair" CHECK (("purgeAt" IS NULL) = ("trashId" IS NULL));

-- Автор устанавливается только на время транзакции. В журнал попадают изменившиеся поля.
CREATE FUNCTION record_operation_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    actor uuid := NULLIF(current_setting('mintyflow.actor', true), '')::uuid;
    before_values jsonb;
    after_values jsonb;
BEGIN
    IF actor IS NULL THEN RETURN NEW; END IF;
    SELECT jsonb_object_agg(k, to_jsonb(OLD)->k), jsonb_object_agg(k, v)
    INTO before_values, after_values
    FROM jsonb_each(to_jsonb(NEW)) AS fields(k, v)
    WHERE k <> 'trashId' AND v IS DISTINCT FROM (to_jsonb(OLD)->k);
    IF before_values IS NOT NULL THEN
        INSERT INTO "OperationChange" ("operationId", "authorId", previous, current)
        VALUES (NEW.id, actor, before_values, after_values);
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER operation_changes AFTER UPDATE ON "Operation"
FOR EACH ROW EXECUTE FUNCTION record_operation_change();
