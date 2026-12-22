## Agent skills

### Отдельные рабочие копии

Каждая отдельная фича или задача выполняется в собственной git worktree с отдельной веткой `<харнесс>/<название-задачи>`, созданной от актуального `main`. Префикс соответствует харнессу или агенту, который ведёт работу: например, `opencode/`, `codex/` или `claude/`. Если харнесс не определён, используйте `feature/`. Существующие ветки `codex/*` сохраняют своё имя. Несколько агентов могут работать параллельно, не затрагивая основную рабочую копию и worktree друг друга. Не вносите изменения в чужую worktree и не переключайте ветки в основной копии репозитория.

Перед началом работы обновите базу: `git fetch origin main`. Удобный способ создать worktree от свежего `origin/main` — `mise run worktree -- opencode/<задача>` (скрипт делает fetch и создаёт `.worktrees/<задача>` с веткой `<харнесс>/<задача>`). Вручную: `git worktree add .worktrees/<задача> -b opencode/<задача> origin/main`. Не используйте произвольные имена веток без префикса харнесса. Если ваша ветка уже отстала от `origin/main`, перенесите изменения через `git rebase origin/main` и повторно запустите `pnpm lint` и `pnpm typecheck`.

Запускайте сессию агента из корня репозитория или worktree, чтобы `AGENTS.md` и `docs/agents/*` читались автоматически; проверьте `git rev-parse --show-toplevel`. Размещайте worktree в `.worktrees/<название-задачи>` (каталог игнорируется Git) или вне репозитория, например в соседнем каталоге. После слияния Pull Request удалите временную worktree и ветку. Особенности Windows Git и разбор сбоев — в [диагностике](docs/agents/diagnostics.md#windows-git-и-worktree).

### Оркестрация в Orca

Если сессия запущена под управлением Orca (`ORCA_CLI_COMMAND` / `ORCA_TERMINAL_HANDLE`) и нужны параллельные дочерние агенты, запускайте их через **Orca orchestration** (`orca orchestration worker-start --environment local ...`), а не через встроенный `subagent` харнесса. Встроенные сабагенты не видны Orca как дочерние воркеры: у них нет статуса, `dispatch_id` и `worker_done`. Подробная инструкция и команды — в [docs/agents/orchestration.md](docs/agents/orchestration.md).

### Навигация

- Разработка, соглашения, локальные команды и TDD: [docs/guides/development.md](docs/guides/development.md).
- Тестирование: `mise run lint`, `mise run test`, `pnpm e2e`, `mise run test-backup`; без Docker доступны `pnpm check:fast` / `mise run check-local`, `mise run api-test-local` и `mise run e2e-local`. Назначение проверок и команды — в разделе [«Проверки Pull Request»](docs/guides/development.md#проверки-pull-request).
- Выпуск версии: [docs/guides/development.md#выпуск-версии](docs/guides/development.md#выпуск-версии) и [docs/production.md#политика-выпуска](docs/production.md#политика-выпуска); статус и проверка после деплоя — `mise run release-status` и `mise run production-status`.
- Две среды: локальная установка и разработка — [docs/guides/deployment.md](docs/guides/deployment.md#локальная-сборка) и [README.md](README.md); продакшен — [docs/production.md](docs/production.md).
- Диагностика и типичные сбои: [docs/agents/diagnostics.md](docs/agents/diagnostics.md).
- Дорожная карта: [docs/roadmap.md](docs/roadmap.md).

### Сеть и прокси

Если не удаётся что-то обновить или подгрузить (пакеты npm/pnpm, образы Docker, движки Prisma, зависимости Playwright и другие загрузки), повторите попытку через HTTP-прокси `18.11.11.2:7890`. В shell задайте `HTTP_PROXY=http://18.11.11.2:7890` и `HTTPS_PROXY=http://18.11.11.2:7890` (при необходимости `ALL_PROXY`), а для Docker используйте прокси в настройках Docker Desktop/daemon, `~/.docker/config.json` (`proxies.default`) или параметры сборки. При `ECONNRESET` на `registry.npmjs.org` во время `docker compose build` проверьте прокси командой `mise run doctor`; подробности — в [диагностике](docs/agents/diagnostics.md#сеть-прокси-и-docker). Прокси не отменяет проверки безопасности и не используется для обхода доступа к данным.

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
