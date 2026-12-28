ALTER TABLE "Account" ADD COLUMN "fx" JSONB;
CREATE TABLE "CurrencyRate" (
  "portfolioId" UUID NOT NULL REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "currency" CHAR(3) NOT NULL,
  "date" CHAR(10) NOT NULL,
  "micros" BIGINT NOT NULL CHECK ("micros" > 0),
  PRIMARY KEY ("portfolioId","currency","date")
);
