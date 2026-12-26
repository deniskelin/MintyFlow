# MintyFlow — инструкции для агентов

## Начало работы

1. Из корня проверьте `git rev-parse --show-toplevel`, `git status -sb` и `git worktree list`. Для анализа и ревью без правок используйте текущую копию без переключения веток.
2. Перед изменениями и при возобновлении сессии обновите базу через `git fetch origin main`. [Сверьте инструкции](docs/agents/diagnostics.md#проверка-окружения-агента) через `mise run agent-doctor` или `git diff --name-only HEAD origin/main -- AGENTS.md docs/agents/`. Продолжайте в своей отдельной worktree этой задачи, включая выданную Orca. Сохраните имя уже назначенной ветки. Для новой задачи из основной, чужой или неясной копии создайте отдельную. Для одноразовой копии вне Orca предпочтительно из основного клона выполнить `mise run worktree -- <харнесс>/<задача> --managed` от свежего `origin/main`. Префикс новой ветки — `codex/`, `opencode/`, `claude/` или `feature/` при неизвестном харнессе. Сохраняйте чужие изменения и ветку основной копии.
3. Проверьте `git log --oneline HEAD..origin/main`. Отставшую чистую ветку со своими коммитами обновите через `git rebase origin/main` и повторите lint и typecheck. [Windows и worktree](docs/agents/diagnostics.md#windows-git-и-worktree).

## Данные и полномочия

Выполняйте порученный этап. Для публикации PR, слияния, выпуска, изменений production и удаления пользовательских данных нужно соответствующее поручение. Скрывайте секреты, содержимое `.env` и cookie в выводе, логах и сообщениях. Проверяйте Compose через `docker compose config --quiet`. Разделяйте локальные и боевые данные.

## Что прочитать до работы

Откройте документы по всем применимым строкам. Начните с `rg --files`, `rg -n` и нужного раздела. После правок смотрите `git diff`.

| Задача | Документы и обязательные действия |
| --- | --- |
| GitHub Issue или спецификация | [Трекер](docs/agents/issue-tracker.md) — проверьте комментарии, связанные PR, коммиты и выполненные критерии. Для triage — [метки](docs/agents/triage-labels.md), для планирования — [дорожная карта](docs/roadmap.md). |
| Бизнес-логика и архитектура | [Правила домена](docs/agents/domain.md), [словарь](GLOSSARY.md), [релевантные ADR](docs/adr/README.md), [архитектура](docs/architecture/architecture.md). Сообщите о конфликте с ADR. |
| `packages/core` | [Финансовая модель](docs/guides/development.md#финансовая-модель) — обязателен TDD. Сначала подтвердите ожидаемое падение теста. Покрытие строк, ветвей и функций от 95%. |
| Запись и пересчёт портфеля | [Правила записи](docs/architecture/portfolio-write.md) |
| API и контракты | [Типизация](docs/architecture/type-safety.md) и [архитектура](docs/architecture/architecture.md) |
| Web, UX и доступность | [Интерфейс](docs/features/interface.md#тексты-и-словари) — строки в словари. Для визуальных изменений — [замеры и сценарии](docs/guides/development.md#ux-аудит-и-замеры-интерфейса). |
| Разработка и установка | [Соглашения](docs/guides/development.md#от-требования-до-релиза), [локальная сборка](docs/guides/deployment.md#локальная-сборка) |
| Сбой | [Диагностика](docs/agents/diagnostics.md). При сбое загрузки повторите через [HTTP-прокси](docs/agents/diagnostics.md#сеть-прокси-и-docker). |
| Production или выпуск | До команд изучите [production](docs/production.md) и [правила выпуска](docs/guides/development.md#выпуск-версии). |
| Параллельная работа в Orca | При `ORCA_CLI_COMMAND`, `ORCA_TERMINAL_HANDLE` или явном запросе Orca до запуска прочитайте [оркестрацию](docs/agents/orchestration.md). Дочерние воркеры — только через Orca orchestration. |
| Инструкции и скиллы | [Зависимости и замены](docs/agents/skills.md), `writing-for-agents` и [контрольные сценарии](docs/agents/scenarios.md) |

## Проверки и завершение

- Код и имена — на английском, комментарии, документация, Issues и PR — на русском. Для коммитов и заголовков PR обязателен Conventional Commits.
- Выберите [проверки по изменениям](docs/guides/development.md#выбор-проверок). Для документации — `pnpm check:docs`, для кода — `pnpm check:fast --quiet` (включает lint и typecheck). Повторяйте затронутые проверки после изменений и rebase.
- Для PR сверьте [базу и статус](docs/agents/diagnostics.md#перед-открытием-pull-request). До слияния дождитесь успеха обязательных проверок текущего HEAD. Исправляйте ошибки без административного обхода защиты. Слияние — `mise run merge-pr -- <PR>` из другой копии с [безопасной очисткой](docs/ops/p0-worktrees.md#безопасный-merge-любого-pr).
- Сверьте результат с запросом и критериями приёмки, проверьте документацию, `git diff` и `git status`. Укажите изменения, проверки, причины пропусков и риски. Для передачи большой задачи запишите решения, пути и оставшиеся шаги в спецификации или задаче.
