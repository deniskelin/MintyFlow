ALTER TABLE "Portfolio" ADD COLUMN     "calendarChanges" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "calendarDismissed" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "calendarSeen" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "calendarVersion" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Operation" ADD COLUMN     "manualDate" BOOLEAN NOT NULL DEFAULT false;

-- Сохраняем даты исключений, созданных до разделения ручных дат и прочих правок.
UPDATE "Operation" SET "manualDate"=true WHERE "seriesId" IS NOT NULL AND "exception" AND NOT "provisional";
