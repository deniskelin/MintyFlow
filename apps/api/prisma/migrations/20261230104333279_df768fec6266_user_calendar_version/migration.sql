ALTER TABLE "User" ADD COLUMN "calendarVersion" INTEGER NOT NULL DEFAULT 0;

-- Пользователь, уже загрузивший календарь хотя бы в одном доступном портфеле,
-- не должен загружать его повторно в новых портфелях.
UPDATE "User" AS u
SET "calendarVersion" = loaded."calendarVersion"
FROM (
  SELECT "userId", MAX("calendarVersion") AS "calendarVersion"
  FROM (
    SELECT "ownerId" AS "userId", "calendarVersion" FROM "Portfolio"
    UNION ALL
    SELECT m."userId", p."calendarVersion"
    FROM "Membership" AS m
    JOIN "Portfolio" AS p ON p."id" = m."portfolioId"
  ) AS access
  WHERE "calendarVersion" > 0
  GROUP BY "userId"
) AS loaded
WHERE u."id" = loaded."userId" AND u."calendarVersion" < loaded."calendarVersion";
