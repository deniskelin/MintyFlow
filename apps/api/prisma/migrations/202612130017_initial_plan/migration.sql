ALTER TABLE "Operation" ADD COLUMN "initialPlan" JSONB;

-- Изменения хранят только изменившиеся поля. Берём первое старое значение каждого поля независимо.
UPDATE "Operation" o SET "initialPlan" = jsonb_build_object(
 'date', COALESCE((SELECT previous->>'planned' FROM "OperationChange" c WHERE c."operationId"=o.id AND previous ? 'planned' ORDER BY c.id LIMIT 1), o.planned),
 'amount', COALESCE((SELECT previous->>'amount' FROM "OperationChange" c WHERE c."operationId"=o.id AND previous ? 'amount' ORDER BY c.id LIMIT 1), o.amount::text)
)
WHERE NOT COALESCE((SELECT (previous->>'closed')::boolean FROM "OperationChange" c WHERE c."operationId"=o.id AND previous ? 'closed' ORDER BY c.id LIMIT 1), o.closed);

-- При создании сразу выполненной операции первоначального плана нет.
CREATE FUNCTION capture_initial_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT NEW.closed THEN
   NEW."initialPlan" := jsonb_build_object('date', NEW.planned, 'amount', NEW.amount::text);
 ELSE
   NEW."initialPlan" := NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER initial_plan BEFORE INSERT ON "Operation" FOR EACH ROW EXECUTE FUNCTION capture_initial_plan();
