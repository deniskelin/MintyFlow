CREATE TYPE "AccountBase" AS ENUM ('CASH', 'DEBIT', 'CREDIT', 'SAVINGS', 'BROKERAGE', 'DEPOSIT', 'OTHER', 'LOAN');

CREATE TYPE "CreditMode" AS ENUM ('OWN', 'LIMIT', 'BALANCE');

CREATE TABLE "AccountType" (
    "id" UUID NOT NULL,
    "portfolioId" UUID NOT NULL,
    "base" "AccountBase" NOT NULL,
    "name" TEXT,
    "icon" TEXT,
    "color" TEXT,

    CONSTRAINT "AccountType_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TypeRule" (
    "typeId" UUID NOT NULL,
    "since" CHAR(10) NOT NULL,
    "free" BOOLEAN NOT NULL,
    "savings" BOOLEAN NOT NULL,
    "net" BOOLEAN NOT NULL,

    CONSTRAINT "TypeRule_pkey" PRIMARY KEY ("typeId","since")
);

CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "typeId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'RUB',
    "opening" CHAR(10) NOT NULL,
    "balance" BIGINT NOT NULL,
    "limit" BIGINT NOT NULL DEFAULT 0,
    "overdueIncome" BOOLEAN NOT NULL DEFAULT false,
    "overdueExpense" BOOLEAN NOT NULL DEFAULT true,
    "forbidNegative" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AccountRule" (
    "accountId" UUID NOT NULL,
    "since" CHAR(10) NOT NULL,
    "free" BOOLEAN,
    "savings" BOOLEAN,
    "net" BOOLEAN,
    "creditMode" "CreditMode" NOT NULL DEFAULT 'OWN',

    CONSTRAINT "AccountRule_pkey" PRIMARY KEY ("accountId","since")
);

CREATE INDEX "AccountType_portfolioId_idx" ON "AccountType"("portfolioId");

CREATE INDEX "Account_typeId_idx" ON "Account"("typeId");

ALTER TABLE "AccountType" ADD CONSTRAINT "AccountType_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TypeRule" ADD CONSTRAINT "TypeRule_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "AccountType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Account" ADD CONSTRAINT "Account_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "AccountType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AccountRule" ADD CONSTRAINT "AccountRule_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "AccountType" ("id","portfolioId","base")
SELECT gen_random_uuid(), p.id, b FROM "Portfolio" p CROSS JOIN unnest(enum_range(NULL::"AccountBase")) AS b;
