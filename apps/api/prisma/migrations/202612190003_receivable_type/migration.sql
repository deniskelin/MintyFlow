INSERT INTO "AccountType" ("id", "portfolioId", "base")
SELECT gen_random_uuid(), "id", 'RECEIVABLE' FROM "Portfolio";
