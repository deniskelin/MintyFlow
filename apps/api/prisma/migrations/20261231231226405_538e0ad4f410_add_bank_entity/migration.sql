-- Банк становится отдельной сущностью портфеля: счета ссылаются на неё через bankId.
CREATE TABLE "Bank" (
    "id" UUID NOT NULL,
    "portfolioId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Bank_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Bank_portfolioId_normalized_key" ON "Bank"("portfolioId", "normalized");

ALTER TABLE "Bank" ADD CONSTRAINT "Bank_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Account" ADD COLUMN "bankId" UUID;

ALTER TABLE "Account" ADD CONSTRAINT "Account_bankId_fkey" FOREIGN KEY ("bankId") REFERENCES "Bank"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Account_bankId_idx" ON "Account"("bankId");

-- Переносим ранее введённые текстовые названия банков в справочник портфеля.
INSERT INTO "Bank" ("id", "portfolioId", "name", "normalized", "createdAt")
SELECT
    gen_random_uuid(),
    "AccountType"."portfolioId",
    MIN(btrim(regexp_replace("Account"."bank", '\s+', ' ', 'g'))),
    lower(btrim(regexp_replace("Account"."bank", '\s+', ' ', 'g'))),
    MIN("Account"."createdAt")
FROM "Account"
JOIN "AccountType" ON "AccountType"."id" = "Account"."typeId"
WHERE "Account"."bank" IS NOT NULL AND btrim("Account"."bank") <> ''
GROUP BY "AccountType"."portfolioId", lower(btrim(regexp_replace("Account"."bank", '\s+', ' ', 'g')));

UPDATE "Account"
SET "bankId" = "Bank"."id"
FROM "AccountType", "Bank"
WHERE "Account"."typeId" = "AccountType"."id"
  AND "Account"."bank" IS NOT NULL
  AND btrim("Account"."bank") <> ''
  AND "Bank"."portfolioId" = "AccountType"."portfolioId"
  AND "Bank"."normalized" = lower(btrim(regexp_replace("Account"."bank", '\s+', ' ', 'g')));

ALTER TABLE "Account" DROP COLUMN "bank";
