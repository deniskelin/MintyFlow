## Agent skills

### Отдельные рабочие копии

Каждая отдельная фича или задача выполняется в собственной git worktree с отдельной веткой `<харнесс>/<название-задачи>`, созданной от актуального `main`. Префикс соответствует харнессу или агенту, который ведёт работу: например, `opencode/`, `codex/` или `claude/`. Если харнесс не определён, используйте `feature/`. Существующие ветки `codex/*` сохраняют своё имя. Несколько агентов могут работать параллельно, не затрагивая основную рабочую копию и worktree друг друга. Не вносите изменения в чужую worktree и не переключайте ветки в основной копии репозитория.

Размещайте worktree в `.worktrees/<название-задачи>` (каталог игнорируется Git) или вне репозитория, например в соседнем каталоге. После слияния Pull Request удалите временную worktree и ветку. Особенности Windows Git и разбор сбоев — в [диагностике](docs/agents/diagnostics.md#windows-git-и-worktree).

### Навигация

- Разработка, соглашения, локальные команды и TDD: [docs/development.md](docs/development.md).
- Тестирование: `mise run lint`, `mise run test`, `pnpm e2e`, `mise run test-backup`; назначение проверок и команды — в разделе [«Проверки Pull Request»](docs/development.md#проверки-pull-request).
- Выпуск версии: [docs/development.md#выпуск-версии](docs/development.md#выпуск-версии) и [docs/production.md#политика-выпуска](docs/production.md#политика-выпуска).
- Две среды: локальная установка и разработка — [docs/deployment.md](docs/deployment.md#локальная-сборка) и [README.md](README.md); продакшен — [docs/production.md](docs/production.md).
- Диагностика и типичные сбои: [docs/agents/diagnostics.md](docs/agents/diagnostics.md).
- Дорожная карта: [docs/roadmap.md](docs/roadmap.md).

### Сеть и прокси

Если не удаётся что-то обновить или подгрузить (пакеты npm/pnpm, образы Docker, движки Prisma, зависимости Playwright и другие загрузки), повторите попытку через HTTP-прокси `18.11.11.2:7890`. В shell задайте `HTTP_PROXY=http://18.11.11.2:7890` и `HTTPS_PROXY=http://18.11.11.2:7890` (при необходимости `ALL_PROXY`), а для Docker используйте прокси в настройках Docker Desktop/daemon или параметры сборки. Прокси не отменяет проверки безопасности и не используется для обхода доступа к данным.

### Issue tracker

Issues and specs are tracked in GitHub Issues.
See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five standard Matt Pocock triage labels.
See `docs/agents/triage-labels.md`.

### Domain docs

Single-context repository with a root glossary and ADRs.
See `docs/agents/domain.md`.

### Зависимости скиллов

`AGENTS.md` и `docs/agents/*.md` настраивают внешние инженерные скиллы (issue tracker, triage labels, domain docs). Скиллы не хранятся в репозитории и устанавливаются в окружение харнесса. Карта зависимостей и результат проверки, включая `writing-for-agents`, — в [docs/agents/skills.md](docs/agents/skills.md).
