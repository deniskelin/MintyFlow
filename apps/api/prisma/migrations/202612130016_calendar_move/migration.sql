ALTER TABLE "Portfolio" ADD COLUMN     "lastMove" JSONB;

-- Один снимок последнего переноса на портфель. Автор и состояние проверяются при отмене.
