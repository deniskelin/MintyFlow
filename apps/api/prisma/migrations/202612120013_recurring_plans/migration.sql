ALTER TABLE "Operation" ADD COLUMN     "exception" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "provisional" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "scheduled" CHAR(10),
ADD COLUMN     "seriesId" UUID,
ADD COLUMN     "slot" TEXT,
ADD COLUMN     "suspended" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "RecurringSeries" (
    "id" UUID NOT NULL,
    "portfolioId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "schedule" JSONB NOT NULL,
    "versions" JSONB NOT NULL,
    "pauses" JSONB NOT NULL DEFAULT '[]',
    "issued" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "through" CHAR(10) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecurringSeries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RecurringSeries_portfolioId_through_idx" ON "RecurringSeries"("portfolioId", "through");

CREATE UNIQUE INDEX "Operation_seriesId_slot_kind_key" ON "Operation"("seriesId", "slot", "kind");

ALTER TABLE "Operation" ADD CONSTRAINT "Operation_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "RecurringSeries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "RecurringSeries" ADD CONSTRAINT "RecurringSeries_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RecurringSeries" ADD CONSTRAINT "RecurringSeries_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Operation" ADD CONSTRAINT "Operation_series_slot" CHECK (("seriesId" IS NULL) = ("slot" IS NULL));
