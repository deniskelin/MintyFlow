# Domain Docs

This repository uses a single bounded context.

## Before exploring

- Read `GLOSSARY.md` at the repository root.
- Read relevant architectural decisions via the [ADR index](../adr/README.md).
- Report missing references when they affect the decision.

## Vocabulary

Use the terminology defined in the glossary.
Record missing domain concepts through domain-modeling.

## Architecture

Explicitly flag conflicts with existing ADRs.

## Изменение модели счёта или справочника портфеля

Проверьте все слои, где модель отражается отдельно:

- Prisma и миграция: `apps/api/prisma/schema.prisma`, `docs/agents/database-review.md`;
- контракты: `packages/contracts/src/models.ts`, `routes.ts` (онлайн- и офлайн-схемы), `data-archive.ts`, `audit-labels.ts`;
- ядро: `packages/core/src/read-model.ts`;
- API: `apps/api/src/accounts.ts`, `portfolio-projection.ts`, `data-archive/{exports,apply,imports}.ts`;
- веб: `account-shared.tsx`, офлайн-проекция и её фикстуры, `portfolio-client.ts`, `offline-capability.ts`;
- тесты и документация: `apps/api/test/integration/{accounts,data-archive}.ts`, `packages/contracts/test/routes.baseline.ts`, `docs/features/{accounts,data-archive}.md`, `GLOSSARY.md`.

Справочник портфеля (например, банк) живёт в своей таблице с `portfolioId`, уникальным нормализованным именем и ссылкой из сущности через nullable FK; при удалении справочной записи ссылка обнуляется, а не удаляет финансовые данные.
