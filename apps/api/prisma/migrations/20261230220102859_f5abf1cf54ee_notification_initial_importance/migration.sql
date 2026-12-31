ALTER TABLE "Notification" ADD COLUMN "initialImportance" TEXT, ADD COLUMN "stageStartedAt" TIMESTAMPTZ(3);

-- Начало эпизода фиксируется также для карточек, созданных через SQL.
CREATE FUNCTION notification_stage_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR (OLD.status <> 'active' AND NEW.status = 'active') THEN
    NEW."initialImportance" := NEW.importance;
    NEW."stageStartedAt" := NEW."updatedAt";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notification_stage_origin BEFORE INSERT OR UPDATE OF status ON "Notification"
FOR EACH ROW EXECUTE FUNCTION notification_stage_origin();
