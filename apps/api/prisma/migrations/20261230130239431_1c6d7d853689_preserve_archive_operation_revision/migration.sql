-- При импорте архива дочерние триггеры не должны менять revision операции,
-- иначе архив меняет собственный канонический хеш и ломает повторное сравнение.
CREATE OR REPLACE FUNCTION "mintyflow_bump_operation_revision"() RETURNS trigger AS $$
BEGIN
  IF current_setting('mintyflow.preserve_operation_revision', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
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
