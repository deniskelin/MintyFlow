-- Сохраняем initialPlan, переданный импортом архива, и заполняем его только
-- для операций, созданных приложением без исходного плана.
CREATE OR REPLACE FUNCTION capture_initial_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."initialPlan" IS NULL AND NOT NEW.closed THEN
    NEW."initialPlan" := jsonb_build_object('date', NEW.planned, 'amount', NEW.amount::text);
  END IF;
  RETURN NEW;
END $$;
