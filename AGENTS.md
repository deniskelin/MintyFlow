# MintyFlow — инструкции для агентов

## Начало работы

**Дочерние сессии Orca.** Независимо от агента и модели все воркеры, включая ревью, запускаются из главной сессии через [`mise run orca-child`](docs/agents/orchestration.md). Каждый получает отдельную дочернюю копию от HEAD координатора. Воркер сохраняет выданную ветку и базу, пропускает создание копии и rebase на origin/main из шагов 2–3. Дополнительные запуски поручает координатору.

1. Из корня проверьте `git rev-parse --show-toplevel`, `git status -sb` и `git worktree list`. Для анализа и ревью без правок используйте текущую копию без переключения веток. На Windows передавайте `rg` каталог и `--glob`, а не маску в пути (`rg -n "шаблон" apps/web/src --glob "*.css"`).
2. Перед изменениями и при возобновлении сессии обновите базу через `git fetch origin main`. [Сверьте инструкции](docs/agents/diagnostics.md#проверка-окружения-агента) через `mise run agent-doctor` или `git diff --name-only HEAD origin/main -- AGENTS.md docs/agents/`. Продолжайте в своей отдельной worktree этой задачи, включая выданную Orca. Сохраните имя уже назначенной ветки. Для новой задачи из основной, чужой или неясной копии создайте отдельную. Для одноразовой копии вне Orca предпочтительно из основного клона выполнить `mise run worktree -- <харнесс>/<задача> --managed` от свежего `origin/main`. Префикс новой ветки — `codex/`, `opencode/`, `claude/` или `feature/` при неизвестном харнессе. Сохраняйте чужие изменения и ветку основной копии. Для worktree, созданной `mise run worktree` или `mise run orca-child`, зависимости устанавливаются автоматически. В копии без `node_modules` до любых `pnpm`-команд один раз выполните `pnpm install --frozen-lockfile --ignore-scripts`: параллельный автозапуск установки в pnpm 11 даёт `EEXIST`/`EPERM`.
3. Проверьте `git log --oneline HEAD..origin/main`. Отставшую чистую ветку со своими коммитами обновите через `git rebase origin/main` и повторите lint и typecheck. Если rebase изменил `pnpm-lock.yaml`, перед проверками повторите `pnpm install --frozen-lockfile --ignore-scripts`. Если в ветке остались незакоммиченные изменения прошлой задачи, зафиксируйте их и перебазируйте ветку до новой правки, а визуальные эталоны обновляйте после rebase. [Windows и worktree](docs/agents/diagnostics.md#windows-git-и-worktree).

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
| Web, UX и доступность | [Интерфейс](docs/features/interface.md#тексты-и-словари) — строки в словари. При изменении видимой разметки или текстов существующих экранов обновите Linux-эталоны через `mise run visual-baselines` после push до слияния, локальная проверка — `mise run check-ui`. [Замеры и сценарии](docs/guides/development.md#ux-аудит-и-замеры-интерфейса). При сквозных изменениях маршрутов, навигации или общей оболочки — полный `mise run e2e-linux` до push. |
| Меню и ярлыки | [Интерфейс](docs/features/interface.md#навигация) — карта файлов и миграция настроек порядка меню (`apps/web/src/navigation.tsx`, `shortcut-list.tsx`, `capabilities-screen.tsx`, `packages/contracts/src/settings.ts`). |
| Разработка и установка | [Соглашения](docs/guides/development.md#от-требования-до-релиза), [локальная сборка](docs/guides/deployment.md#локальная-сборка) |
| Документация | [Проверки Pull Request](docs/guides/development.md#проверки-pull-request) и [контрольные сценарии](docs/agents/scenarios.md) |
| Сбой | [Диагностика](docs/agents/diagnostics.md). При сбое загрузки повторите через [HTTP-прокси](docs/agents/diagnostics.md#сеть-прокси-и-docker). |
| Production или выпуск | До команд изучите [production](docs/production.md) и [правила выпуска](docs/guides/development.md#выпуск-версии). |
| Инструкции и скиллы | [Зависимости и замены](docs/agents/skills.md), `writing-for-agents` и [контрольные сценарии](docs/agents/scenarios.md) |

## Проверки и завершение

- Код и имена — на английском, комментарии, документация, Issues и PR — на русском. Для коммитов и заголовков PR обязателен Conventional Commits.
- Документация поставляется в `main` отдельным путём: PR, где изменены только файлы `*.md`, проходит сокращённый `checks` — задание `docs_check` запускает тесты и проверку документации, а `quality`, `backend`, `operations`, `scripts`, `weights` и `browser` пропускаются. Коммиты `docs(...)` не создают релиз, `verify` и деплой; любой не-Markdown файл в PR включает полный набор проверок.
- Выберите [проверки по изменениям](docs/guides/development.md#выбор-проверок). Для документации — `pnpm check:docs`, для кода — `pnpm check:fast --quiet` (включает сборку веб-клиента с бюджетом, lint и typecheck). Точечный `pnpm --filter @mintyflow/web typecheck` требует собранных `@mintyflow/core` и `@mintyflow/contracts`; используйте корневой `pnpm typecheck` или `pnpm check:fast`. Перед PR выполните `mise run pr-preflight`: она подскажет обязательные проверки по изменённым файлам, включая полный `mise run e2e-linux` для навигации и оболочки. Повторяйте затронутые проверки после изменений и rebase. Длинные локальные прогоны запускайте с записью вывода в файл в игнорируемом каталоге `.local` и читайте файл, а не оборачивайте в PowerShell `Select-Object -Last`; ожидание `mise run watch-ci` для длинных workflow запускайте в фоне.
- Для PR сверьте [базу и статус](docs/agents/diagnostics.md#перед-открытием-pull-request). До слияния дождитесь успеха обязательных проверок текущего HEAD. Исправляйте ошибки без административного обхода защиты. Слияние — `mise run merge-pr -- <PR>` из другой копии с [безопасной очисткой](docs/ops/p0-worktrees.md#безопасный-merge-любого-pr).
- Сверьте результат с запросом и критериями приёмки, проверьте документацию, `git diff` и `git status`. Укажите изменения, проверки, причины пропусков и риски. Для передачи большой задачи запишите решения, пути и оставшиеся шаги в спецификации или задаче.
