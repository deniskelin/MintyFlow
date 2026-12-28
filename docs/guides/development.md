# Разработка MintyFlow

## Устройство репозитория

Команда использует pnpm Workspaces и Turborepo. Целевая структура соответствует [архитектуре](../architecture/architecture.md) и [плану развёртывания](deployment.md).

| Путь                                                                       | Ответственность                                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `apps/web`                                                                 | React, PWA и пользовательские сценарии                                     |
| `apps/api`                                                                 | NestJS, доступ к данным, авторизация и Prisma                              |
| `packages/core`                                                            | Финансовые правила и расчёты без зависимостей от интерфейса, NestJS и базы |
| `packages/contracts`                                                       | Типы и схемы обмена данными через API                                      |
| `packages/ui`                                                              | Компоненты [утверждённого интерфейса](../features/interface.md)                        |
| `packages/config`                                                          | Общие настройки инструментов разработки                                    |
| `infrastructure/caddy`, `infrastructure/postgres`, `infrastructure/backup` | Прокси, база и резервное копирование                                       |
| `docs`                                                                     | Описание продукта, архитектура и решения                                   |
| `.github/workflows`                                                        | Проверки и выпуск релизов                                                  |

Базовый `compose.yaml` всегда указывайте первым. В [infrastructure/compose](../../infrastructure/compose/) находятся общая конфигурация сборки, режимы разработки, тестов, E2E и восстановления. Путь контекста сборки в `compose.build.yaml` отсчитывается от файла, подключённого через `extends`.

Файлы `compose.https.yaml`, `compose.external.yaml` и `compose.images.yaml` остаются рядом с `compose.yaml`. Команда `mise run update` из уже установленных версий после переключения тега повторно открывает их по имени из корня. Перенос этих трёх файлов потребует совместимого перехода для старых установок.

Соглашения о типах, контрактах API и проверках типов описаны в [спецификации типобезопасности](../architecture/type-safety.md).

## От требования до релиза

1. Описать согласованное требование в GitHub Issues и определить критерии приёмки.
2. Разбить его на подзадачи, указать зависимости и связать с [этапами разработки](../roadmap.md).
3. [Выбрать рабочую копию и обновить базу](../../AGENTS.md#начало-работы), подготовить изменения и тесты.
4. Открыть Pull Request со ссылкой на задачу. Провести ревью и дождаться успешных проверок перед объединением с `main`.
5. Для выпуска использовать версию по Semantic Versioning и Git-тег. Автоматически формировать журнал изменений и GitHub Release.

Код, имена сущностей в коде и сообщения коммитов пишутся на английском. Для коммитов и заголовков Pull Request используется Conventional Commits: тип и область заголовка пишутся на английском (`fix:`, `feat(web):`, `chore(main):` и т. п.), описание после двоеточия может быть на русском. Заголовок Pull Request проверяется в CI. Комментарии в коде, документация проекта, Issues и Pull Requests ведутся на русском. Язык интерфейса первой версии — русский. Пользовательские строки выносятся в ресурсы локализации с начала разработки; новые строки идут в основные словари, а правила и проверка описаны в [текстах и словарях](../features/interface.md#тексты-и-словари).

## Проверки Pull Request

CI выполняет `pnpm audit --prod --audit-level high` и общий аудит с тем же порогом. В настройках GitHub включите граф зависимостей, Dependabot alerts и Dependabot security updates. [Dependabot](../../.github/dependabot.yml) объединяет исправления безопасности уровня patch для npm в один PR. Плановые PR обновления версий отключены. Сохраняйте префикс `chore(deps)` при слиянии, чтобы исправления попали в следующий плановый выпуск. Срочный выпуск оформляйте отдельно по регламенту.

Workflow [«Проверки MintyFlow»](../../.github/workflows/checks.yml) запускается для Pull Request и вызывается из workflow выпуска для проверки точного коммита релиза; пуш в `main` сам по себе проверки не запускает. Для всех PR, включая документацию и версии, обязательна успешная проверка `checks`. Правка заголовка запускает проверку заново. При повторном запуске заголовок читается из GitHub API. Проверки PR от Release Please и требования к токену описаны в [политике выпуска](../production.md#политика-выпуска); при необходимости ручного повтора выполните `gh workflow run checks.yml --ref <ветка-PR>`, для main — `--ref main`. Перед публикацией коммит релиза проверяется заново.

Для файлов `.mjs` в `docs/ux-audit/` и его подкаталогах отдельно запускается [лёгкая проверка UX](../../.github/workflows/ux-measurements.yml). Она устанавливает зависимости и Chromium и выполняет `node --test docs/ux-audit/measure.test.mjs`. Та же команда остаётся в основной проверке приложения и релиза. В смешанном PR могут выполняться обе проверки. Для чтения репозитория достаточно права `contents: read`. Тесты не используют секреты семейной установки.

### Создание миграции

Запустите `mise run migration -- add_account_note` и заполните созданный migration.sql. Имя включает время UTC с миллисекундами и случайный суффикс для параллельных рабочих копий. Команда `pnpm check:migrations` входит в lint и проверяет формат, уникальность времени и наличие SQL. При совпадении времени создайте заново только свою ещё не применённую миграцию. Опубликованные миграции сохраняют имена. Их исходный список зафиксирован в `infrastructure/checks/legacy-migrations.txt` и не пополняется при обычной разработке.

### Выбор проверок

В GitHub Actions параллельно выполняются quality (стиль и типы), backend (API и миграции), operations (изолированные проверки эксплуатации), scripts (Node.js, UX и аудит зависимостей) и три части browser. Итоговый статус `checks` требует успеха всех заданий. Для диагностики откройте упавшее задание. Артефакты браузера разделены по номеру части.

Полная проверка запускается при открытии и повторном открытии PR и при изменении коммитов. Правки описания и перевод из черновика не перезапускают сборку. Заголовок проверяет отдельный workflow при открытии, обновлении коммитов и изменении заголовка. Перед слиянием его также проверяет `merge-pr`.

Задание `weights` получает длительности тестов из журнала последнего успешного запуска проверок PR. Три группы Playwright используют один набор замеров. Наиболее долгие файлы назначаются наименее загруженной группе первыми. Если журнал недоступен или неполон, используются данные из `infrastructure/checks/browser-times.json`. Для нового файла без замеров берётся 3 секунды. Резервные данные можно обновить командой `gh run view <ID> --log | node infrastructure/checks/update-browser-times.mjs`. Задание scripts сверяет три группы с полным списком Playwright. В CI и локальной команде `mise run e2e-linux` используется образ Playwright с Chromium и системными зависимостями. Версия берётся из package.json.

После завершения проверок PR откройте Actions → «Метрики CI» → Summary. В отчёте показаны время запуска с очередью, медиана и P95 по последним 20 успешным проверкам без перезапуска из выборки 50 успешных запусков. Для расхода минут суммируется длительность всех завершённых заданий PR на его ветке, включая параллельные задания, отмены и повторы. Это время работы раннеров без тарифного округления. Сам отчёт выполняется отдельно на коде из основной ветки и не блокирует слияние.

Кэш pnpm зависит от lock-файла. Backend сохраняет слои BuildKit до стадии миграций включительно. Operations и группы браузера читают этот кэш. На чистом раннере без кэша каждое задание самостоятельно собирает нужные образы.

Перед PR с изменениями интерфейса выполните `mise run check-ui` с запущенным Docker. В Linux проверяются CSS, контраст пользовательских цветов и визуальные сценарии без перезаписи эталонов. Для проверки контраста сравниваются цвет значка и фон предпросмотра в обеих темах. При отношении ниже 3 к 1 форма показывает подсказку и позволяет сохранить выбранный цвет.


Применяйте все подходящие строки. В новой worktree для локальных проверок кода сначала выполните `pnpm install --frozen-lockfile --ignore-scripts`. Для проверки документации достаточно Node.js 24.

| Изменение | Проверка |
| --- | --- |
| Markdown и инструкции | `pnpm check:docs` или `node infrastructure/checks/docs.mjs`, для маршрутов — [контрольные сценарии](../agents/scenarios.md) |
| Код и скрипты | `pnpm check:fast --quiet`, при изменении ядра проверьте [покрытие](#финансовая-модель) |
| API и контракты | Дополнительно `mise run api-test-local` или `mise run api-test-docker` и тесты контрактов |
| Web, стили, компоненты | Затронутые E2E через `mise run e2e -- <аргументы>`, [визуальные эталоны](#визуальные-эталоны) и [доступность](#ux-аудит-и-замеры-интерфейса) |
| Dockerfile, .dockerignore, workspace-зависимости, lockfile | Настоящая сборка через `mise run lint` и `mise run test` либо зелёный CI |
| Worktree и merge | [Изолированные тесты скриптов](../ops/p0-worktrees.md#проверка) |
| Выпуск, production | [Политика выпуска](../production.md#политика-выпуска), `mise run release-status` и `mise run production-status` |

[Быстрый workflow документации](../../.github/workflows/docs.yml) проверяет локальные Markdown-ссылки и заголовки, пути в AGENTS.md, команды, номера и индекс ADR, актуальность ссылок на UX-отчёты и правила merge. Полный `checks` выполняет эту проверку на каждом PR, включая переименования файлов вне документации. Ссылки проверяются с учётом регистра на всех платформах.

### Минуты GitHub Actions

Репозиторий публичный, поэтому стандартные runner'ы GitHub-hosted не расходуют платные минуты Actions, но лишние запуски всё равно замедляют обратную связь и засоряют очередь. Чтобы не запускать их впустую:

- проверки не запускаются на push в `main`;
- `release.yml` один раз вызывает проверки на точном коммите тега и после публикации запускает `production.yml` через `workflow_dispatch`, поэтому продакшен не стартует на каждый push;
- мониторинг по расписанию работает на сервере скриптом `infrastructure/production/monitor.sh`, а workflow `monitor.yml` запускается только вручную.

Не добавляйте `push` в триггеры `checks.yml` и не возвращайте `workflow_run` в `production.yml` без необходимости: короткие job-ы запускаются на каждый push и впустую занимают очередь CI.

Для интеграционных API-тестов `infrastructure/compose/compose.test.yaml` монтирует `apps/api/src` и `apps/api/test`: unit-тесты проверяют чистые модули (часовые пояса, конфигурацию уведомлений, разбор команд бота), а интеграционные сценарии — HTTP и PostgreSQL. В тестовом окружении `TEST_RATE_LIMIT_TOTAL=1000` снимает связь между файлами тестов, `TEST_CONFIRM_LIMIT=1000` отдельно поднимает лимит подтверждений действий (`confirm:*`) без ослабления лимита входа по email, а `TEST_TELEGRAM_TTL_MS=4000` позволяет проверить истечение ссылок; боевые значения по умолчанию (10 на ключ и 60 суммарно) не меняются. `infrastructure/compose/compose.e2e.yaml` возвращает обычный срок для браузерных сценариев. Адреса API-тестов задаются `MINTYFLOW_TEST_ORIGIN` (по умолчанию `http://web:8080`) и `MINTYFLOW_INTERNAL_ORIGIN` (`http://api:3000`), поэтому те же тесты работают вне Compose.

| Команда                                                                                      | Что проверяем                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mise run doctor`                                                                            | Git, Docker и Compose, Node.js, пути `node`/`pnpm`, PostgreSQL 17 для `e2e-local`/`api-test-local`, Docker proxy, mise, gh, свободное место, `.env`, конфигурация Compose и локальный порт |
| `mise run check`                                                                             | Compose-конфигурации, линтеры, проверка SHA и синтаксиса GitHub Actions, тесты API и ядра, серверные сценарии, резервные копии и модульные тесты скриптов                              |
| `mise run lint`                                                                              | Prettier, ESLint и типы TypeScript в отдельном контейнере с клиентом Prisma, включая скрипты `infrastructure/checks` и `infrastructure/release`                                 |
| `mise run worktree -- opencode/<задача>`                                                     | Fetch `origin/main` и создание worktree `.worktrees/<задача>` с веткой `<харнесс>/<задача>` от актуальной базы                                                                  |
| `mise run agent-doctor` | [Проверка инструкций и окружения](../agents/diagnostics.md#проверка-окружения-агента) |
| `mise run retained-cleanup` | [Предпросмотр сохранённых каталогов](../ops/p0-worktrees.md#сохранённые-каталоги) |
| `mise run worktree-cleanup -- <PR> --merge` | Squash merge с [автоматической очисткой](../ops/p0-worktrees.md) для копий, созданных с `--managed`. Для уже слитого PR доступны `--dry-run` и `--apply`. |
| `mise run merge-pr -- <PR>` | Безопасный squash merge любого PR из основной копии или другой worktree (не из worktree PR): проверка PR, `--match-head-commit`, подтверждение merge и шаги compare-and-delete очистки ([правила](../ops/p0-worktrees.md#безопасный-merge-любого-pr)) |
| `pnpm check:fast` / `mise run check-local`                                                   | Быстрые проверки без Docker и сети: сборка и тесты ядра и контрактов, тесты веба и модульные тесты API (`test:unit`), lint и typecheck                                                           |
| `mise run api-test-local`                                                                    | Интеграционные API-тесты без Docker на временной локальной PostgreSQL 17 (нужен `initdb`/`pg_ctl` в PATH или `PG_BIN`)                                                          |
| `mise run api-test-docker -- [аргументы vitest]`                                             | Интеграционные API-тесты в Docker; без аргументов — весь набор, с аргументами — отдельный файл/фильтр Vitest (например, `test/integration/auth.test.ts`); `--no-build` переиспользует образы. Контейнеры останавливаются и при ошибке |
| `mise run cleanup-merged-worktrees -- [--apply]`                                             | После закрытия сессий удаляет чистые worktree и локальные ветки, чьи PR уже слиты в `main`; без `--apply` только показывает план                                                          |
| `mise run e2e-local`                                                                         | Браузерные E2E-сценарии без Docker на временной локальной PostgreSQL и встроенном статическом прокси                                                                             |
| `mise run test`                                                                              | Образы клиента и API, версия в health и `/version.txt`, миграции на чистой PostgreSQL, тесты ядра и контрактов, тесты веб-клиента, Vitest через Caddy и отсутствие расхождений схемы с Prisma; локально проект Compose уникален для worktree (`MINTYFLOW_TEST_PROJECT` переопределяет имя, в CI — `mintyflow-test`) |
| `mise run e2e-linux` | Полный E2E в Linux через Docker, включая снимки Chromium |
| `mise run test-e2e`                                                                          | Браузерные сценарии Playwright через `pnpm e2e` с фиксированными проектом `mintyflow-e2e` и портом `14173` (требуется `pnpm install` и браузер Chromium)                            |
| `mise run e2e -- <аргументы>`                                                                | Playwright в изолированном проекте `mintyflow-e2e-<ветка>-<суффикс>` и на свободном порту; аргументы передаются без изменений, `MINTYFLOW_E2E_PROJECT`/`MINTYFLOW_E2E_PORT` переопределяют значения |
| `mise run watch-ci -- run <id>` / `mise run watch-ci -- pr <номер> [--sha <commit>]`        | Тихий опрос `gh run view`/`gh pr view` с повторами при сетевых ошибках; `--sha` ждёт обновления head PR после push; полный журнал в `.local/ci-watch.log`, в stdout — смена этапов, длительность и итог с SHA |
| `mise run github-log -- <run-id>`                                                           | Скачивает логи упавших job GitHub Actions в `.local/github-logs` с повторами и `GODEBUG=http2client=0`, печатает путь и хвост |
| `mise run test-local`                                                                        | Проверка запущенной локальной установки: API, БД, версия, интерфейс, PWA и финансовый сценарий в изолированной учётной записи                                                   |
| `mise run test-production`                                                                   | Проверка продакшена: TLS, перенаправление HTTP, API, БД, версия, интерфейс, PWA и финансовый сценарий изолированного аккаунта                                                   |
| `mise run release-status`                                                                    | Последний GitHub Release, черновики, открытый релизный PR, статусы запусков выпуска и продакшена и локальная версия                                                             |
| `mise run production-status`                                                                 | Последний релиз и запуск продакшена, затем публичные проверки и проверки изолированного аккаунта на продакшене                                                                  |
| `mise run backup-verify`                                                                     | Выбор последней или указанной резервной копии, расшифровка и восстановление во временной базе                                                                                   |
| `mise run monitor`                                                                           | Проверка доступности, TLS, API, PostgreSQL и выпуска с оповещением в webhook                                                                                                    |
| `pnpm e2e`                                                                                   | Независимые браузерные сценарии: вход, портфели, счета, операции, календарь, кредиты, аналитика, обмен, декабрьский пример, Telegram-панель и PWA                               |
| `pnpm run visual`                                                                            | Визуальные эталоны главной, операций, счетов, календаря, аналитики и формы операции в двух темах, контраст, доступность и переполнение на 375×812, 390×844, 768×1024 и 1440×900 |
| `mise run test-backup`                                                                       | Ротация, шифрование, восстановление и отказ при повреждении архива                                                                                                              |
| `actionlint`                                                                                 | Синтаксис, выражения и оболочка сценариев GitHub Actions (входит в `mise run check` и CI)                                                                                       |
| `node infrastructure/checks/actions.mjs`                                                     | Все `uses:` в workflows закреплены полным существующим 40-символьным SHA коммита                                                                                                |
| `node --test infrastructure/release/update.test.mjs infrastructure/release/publish.test.mjs` | Порядок обновления, идемпотентная публикация образов и обработка ошибок                                                                                                         |

Новую задачу `mise` из PR до её слияния в `main` запускайте из worktree этого PR (или напрямую `node infrastructure/checks/<script>.mjs ...`): в основной копии `mise run <задача>` до merge и `git pull --ff-only origin main` вернёт `no task <задача> found`, потому что описание задачи находится в `mise.toml` ветки.

### Быстрые локальные проверки без Docker

Для изменений кода без Docker обязательный минимум перед push — `pnpm check:fast` (или `mise run check-local`). Команда последовательно собирает и тестирует ядро и контракты, запускает тесты веб-клиента и модульные тесты API (`pnpm --filter @mintyflow/api test:unit`, включая проверки инвариантов шва записи), затем `pnpm lint` и `pnpm typecheck`. Она не требует Docker и сети; `prelint`/`pretypecheck` автоматически генерируют Prisma-клиент, если клиент отсутствует или изменились схема, миграции, конфигурация Prisma либо `apps/api/package.json`. Команда `pnpm lint` включает `pnpm check:adr` для проверки имён и номеров ADR. Номера уникальны, [индекс ADR](../adr/README.md) содержит прежние обозначения. При расхождении маршрутов контрактов тест покажет добавленные и удалённые маршруты относительно `packages/contracts/test/routes.baseline.ts`; обновляйте baseline осознанно. Команда не заменяет полный `mise run test` и `pnpm e2e`. Для параллельных worktree `mise run test` и `mise run lint` сами выбирают уникальное имя проекта Compose; при необходимости его можно зафиксировать через `MINTYFLOW_TEST_PROJECT`. Если в shell заданы `HTTP_PROXY`/`HTTPS_PROXY`, они автоматически передаются в Docker-сборку.

Полный локальный запуск API- и E2E-тестов без Docker доступен командами `mise run api-test-local` и `mise run e2e-local`. Нужны Node.js 24, pnpm, установленные зависимости (`pnpm install --frozen-lockfile --ignore-scripts`, `pnpm exec playwright install chromium` или `PLAYWRIGHT_CHANNEL=chrome`) и PostgreSQL 17 в PATH (или `PG_BIN` с каталогом `bin`). Если `initdb`/`pg_ctl` не найдены, запускайте браузерные сценарии через Docker — `mise run e2e -- <аргументы>` (или `mise run e2e-linux -- <аргументы>`); `mise run doctor` проверяет наличие PostgreSQL 17 для локального режима. Команда создаёт временную PostgreSQL в `.local/`, применяет миграции, собирает пакеты, поднимает API и локальный статический прокси на свободных портах, прогоняет тесты и удаляет временные данные. `mise run e2e-local -- e2e/offline.spec.mjs` запускает отдельный сценарий. Эти команды повторяют тестовое окружение из `infrastructure/compose/compose.test.yaml`: `CONTRACT_VALIDATION=1`, `TEST_RATE_LIMIT_TOTAL=1000`, `TEST_CONFIRM_LIMIT=1000`, `TEST_TELEGRAM_TTL_MS`, `TEST_PLANNING_DATE=2026-12-12`, Telegram-переменные и `localhost` в `APP_ORIGIN`/адресе браузера. Секреты и временные пароли не печатаются; логи временных процессов удаляются вместе с каталогом.

Для ручного запуска против уже поднятых API и веб-прокси задайте `MINTYFLOW_TEST_ORIGIN=http://localhost:<порт>` и `MINTYFLOW_INTERNAL_ORIGIN=http://localhost:<порт API>`, а для браузерных тестов — `MINTYFLOW_E2E_EXTERNAL=1`, `MINTYFLOW_E2E_ORIGIN=http://localhost:<порт>` и `MINTYFLOW_RESET_TOKEN_COMMAND` с шаблоном `{email}` для выдачи кода сброса пароля (например, `node apps/api/dist/reset-password.js {email}`). Внешний режим не поднимает и не останавливает Compose.

Для Playwright в параллельных worktree используйте `mise run e2e -- <аргументы>`: обёртка сама выбирает уникальный проект Compose и свободный локальный порт. Например, `mise run e2e -- e2e/ux-scale.spec.mjs -g "увеличение текста" --reporter=line`. Явные `MINTYFLOW_E2E_PROJECT` и `MINTYFLOW_E2E_PORT` по-прежнему имеют приоритет, если заданы.

### API integration tests

Интеграционные API-тесты лежат в `apps/api/test/integration`, модульные — в `apps/api/test/unit`. В Docker — `mise run test`, локально — `mise run api-test-local`. Быстрый прогон одного файла или фильтра в Docker — `mise run api-test-docker -- test/integration/auth.test.ts` (без аргументов запускается весь набор `test:integration`, `--no-build` пропускает сборку образов); после ошибки контейнеры всё равно останавливаются. Модульные тесты без БД — `pnpm --filter @mintyflow/api test:unit`, весь интеграционный набор — `pnpm --filter @mintyflow/api test:integration`.
`apps/api/vitest.config.mts` включает legacy-декораторы Nest и `reflect-metadata`, поэтому тесты могут импортировать серверные модули напрямую (например, `writePortfolio`), не только через HTTP.

- `apps/api/test/integration/http.ts` — общий шов: `origin`/`internalOrigin` (переменные `MINTYFLOW_TEST_ORIGIN`/`MINTYFLOW_INTERNAL_ORIGIN`), `api(cookie, path, body)`, `post(path, body, cookie, requestOrigin)`, `json(response, schema)`, `jsonObject(response)`.
- Схемы ответов берите из `@mintyflow/contracts` (`workspaceDataSchema`, `portfolioPresentSchema`, `grantSchema` и т. п.) и читайте ответы через `json(response, schema)`; для сырого объекта используйте `jsonObject` и явный интерфейс вместо `any`.
- Примеры: `apps/api/test/integration/auth.test.ts` (точка входа и общие фикстуры), `apps/api/test/integration/sync.ts` (идемпотентные офлайн-команды), `apps/api/test/integration/contracts.ts` (проверка контрактов и приоритета ошибок).
- Env тестового API берите из `infrastructure/compose/compose.test.yaml`: `CONTRACT_VALIDATION=1`, `TEST_RATE_LIMIT_TOTAL=1000`, `TEST_CONFIRM_LIMIT=1000`, `TEST_TELEGRAM_TTL_MS=4000`, `TEST_PLANNING_DATE=2026-12-12`, Telegram-переменные. Без `TEST_RATE_LIMIT_TOTAL` файл `auth.test.ts` превышает общий лимит подтверждений (60/мин) и получает 429; `TEST_CONFIRM_LIMIT` отдельно поднимает лимит `confirm:*`, не ослабляя лимит входа по email.
- Для прямых запросов к общей PostgreSQL используйте `withTestDatabase` из `apps/api/test/integration/database.ts`. Интеграционные сценарии делят одну БД: фикстуры, вставленные напрямую (например, временные строки для проверки ошибок), удаляйте в `finally`, иначе последующие тесты рабочего пространства унаследуют повреждённые данные и упадут.

### Полный E2E в Linux перед PR

На Windows запустите Docker Desktop в режиме Linux-контейнеров. Из корня рабочей копии выполните `mise run e2e-linux` или `node infrastructure/checks/linux-e2e.mjs` с Node.js 24. Браузер и зависимости устанавливаются внутри Docker. Версия образа Playwright берётся из `package.json`, зависимости из `pnpm-lock.yaml`. Для рендеринга календаря устанавливается `fonts-dejavu-core`.

Каждый запуск получает отдельный проект Compose и временную PostgreSQL. Chromium обращается к `http://localhost:8080` в сетевом пространстве web-контейнера, порты на хосте остаются свободны. Проверка сброса пароля использует CLI из тестовой сборки API. Сокет Docker браузеру не нужен. При завершении, в том числе при ошибке теста, команда удаляет контейнеры, сети, тома и образы проекта. Диагностика остаётся в `.local/e2e-linux/`. Одновременные запуски проводите в разных worktree.

Для одного файла выполните `mise run e2e-linux -- e2e/mobile.spec.mjs`. При согласованных изменениях интерфейса обновите Linux-эталоны точечно (см. [визуальные эталоны](#визуальные-эталоны)) или полностью через `mise run e2e-linux -- e2e/visual.spec.mjs --update-snapshots=all`, проверьте изменённые PNG в `e2e/visual.spec.mjs-snapshots/` и повторите тесты без флага обновления. После полного обновления сверьте `git status` и откатите неотносящиеся PNG, которые изменились из-за локальных различий рендера.

### Бюджет веб-сборки

Команда `pnpm --filter @mintyflow/web build` проверяет три независимых лимита gzip для JS и CSS. Начальная загрузка ограничена 415 КиБ, отложенные модули — 210 КиБ, вся сборка — 610 КиБ. По манифесту Vite основной вес включает index.html как точку входа, все статические зависимости и их стили. Общие файлы считаются один раз. Фоновая загрузка сервис-воркера в расчёт графа импортов не входит. Повторить замер после сборки можно через `pnpm --filter @mintyflow/web bundle:check`. Замеры в Git не записываются. Если лимит превышен, проверьте состав сборки. Пересмотр лимитов в `apps/web/scripts/check-bundle-size.mjs` обоснуйте в PR.

Vite-конфиг клиента (`apps/web/vite.config.mjs`) читает корневой `version.txt`, поэтому при изменении `Dockerfile` или `vite.config.mjs` недостаточно `pnpm check:fast`: запускайте `mise run test` и `pnpm e2e`, которые собирают и проверяют Docker-стадии `checks` и `web-build`.

Для замера холодного старта очистите данные тестового сайта и откройте главную. В Network разделяйте запросы страницы и фонового прекеша service worker. React загружает код прогноза, аналитики и настроек при переходе. Общая таблица стилей сохраняет порядок правил при любой последовательности переходов. Service worker заранее сохраняет эти файлы для работы без сети.

После отрисовки и взаимодействия с формой выполните в консоли браузера `['LCP','INP','CLS'].map(name => [name, performance.getEntriesByName(name, 'mark').at(-1)?.detail])`. Значения LCP и INP указаны в миллисекундах, CLS безразмерен. Отсутствие значения означает, что браузер ещё не сообщил метрику. Последние значения хранятся только в текущем документе и не отправляются на сервер.

### Нагрузка на кредитные графики

В `mise run test` входят два сценария `apps/api/test/integration/loan-load.ts`. Для отдельного прогона на чистой временной базе выполните из корня репозитория

```bash
docker compose -p mintyflow-loan-load -f compose.yaml -f infrastructure/compose/compose.test.yaml build api web migrate test
docker compose -p mintyflow-loan-load -f compose.yaml -f infrastructure/compose/compose.test.yaml run --rm test pnpm --filter @mintyflow/api exec vitest run test/integration/auth.test.ts -t "loan load"
docker compose -p mintyflow-loan-load -f compose.yaml -f infrastructure/compose/compose.test.yaml down -v
```

Аннуитет на 360 месяцев и дифференцированный график на 1 200 месяцев проходят через расчёт, API и PostgreSQL. Для предпросмотра и чтения выполняется по пять серий из четырёх одновременных запросов. Из двух попыток записать одну версию успешна ровно одна. В истории должна быть одна версия, в журнале — 36 уникальных платежей.

Строки `loan-load (ms)` содержат размер запроса в байтах и время в миллисекундах. Сравнивайте медиану, 95-й процентиль и максимум на одной машине. Для расчёта, записи и загрузки рабочего пространства выборка мала, ориентируйтесь на максимум. CI проверяет корректность и ограничивает каждый сценарий 30 секундами. Лимит JSON для предпросмотра и применения графика составляет 512 КиБ.

### Выпуск версии

После изменений в `main` [Release Please](../../.github/release-please-config.json) готовит PR с журналом изменений и версией. Первая версия — `1.0.0`. Для следующих версий учитываются Conventional Commits. В настройках Actions репозитория разрешено создание PR. Бот не выполняет слияние. Для работы Release Please и автоматического запуска проверок на релизном PR в секретах репозитория должен быть `RELEASE_PLEASE_TOKEN` ([политика выпуска](../production.md#политика-выпуска)).

Release Please создаёт релизный PR только для релизных типов коммитов: `fix` даёт патч, `feat` — minor. Служебные типы `ci`, `docs`, `test`, `chore` сами по себе версию не поднимают. Внутренние изменения tooling, CI, документации и e2e без влияния на runtime-код и продовые образы оформляйте `chore(...)`, `test(...)`, `ci(...)` или `docs(...)`: они не должны поднимать версию, запускать полный `verify` и деплой. `fix(...)` и `feat(...)` используйте для изменений, которые должны попасть в релиз: runtime-код, продовые конфиги или образы, либо явно запрошенный выпуск. Если tooling-изменение всё же нужно выпустить, не делайте отдельный релиз ради него — включите его в ближайший релиз или явно оговорите это в PR. Squash-merge берёт тип из заголовка PR (`PR_TITLE`), поэтому заголовок PR и итоговый Conventional Commit должны следовать этому правилу.

Проверки релизного PR, требования к `RELEASE_PLEASE_TOKEN` и диагностика `action_required` описаны в [политике выпуска](../production.md#политика-выпуска). Workflow выпуска дополнительно запускает `verify` на коммите тега.

PR сливаются squash-мержем: в настройках репозитория разрешён только `allow_squash_merge`, `squash_merge_commit_title=PR_TITLE`, `squash_merge_commit_message=BLANK`. Не включайте merge-коммиты и `PR_TITLE` в тело коммита: release-please разберёт заголовок PR из тела merge-коммита как ещё один Conventional Commit и продублирует запись в `CHANGELOG.md`.

Перед выпуском проверьте версию, журнал и результаты CI. При несовместимых изменениях добавьте порядок перехода и возврата в раздел `CHANGELOG.md` для версии (например, в релизный PR): перед публикацией `publish.mjs` переносит этот раздел в тело GitHub Release. Если рабочая копия не на актуальном `main` или отстаёт от `origin/main`, читайте чек-лист и правила выпуска из `origin/main` (`git fetch origin main`, затем `git show origin/main:docs/guides/development.md`) — локальные файлы могут не содержать свежих требований.

Чек-лист выпуска:

1. Проверьте заголовок PR по правилам выпуска выше. Squash берёт `PR_TITLE`, по нему Release Please определяет SemVer. При необходимости измените заголовок через `gh pr edit <номер> --title "fix(...): ..."` и дождитесь повторных проверок. Используйте [процедуру слияния и очистки](../ops/p0-worktrees.md#безопасный-merge-любого-pr).
2. Дождитесь автоматических проверок релизного PR (`checks`, `docs`); требования к токену и диагностика `action_required` — в [политике выпуска](../production.md#политика-выпуска). Workflow выпуска заново запускает `verify` на коммите тега.
3. Слейте релизный PR squash-мержем, затем следите за `release.yml` и `production.yml`: общий статус — `mise run release-status`, ожидание длинных workflow — `mise run watch-ci -- run <run-id>` (для проверок PR — `mise run watch-ci -- pr <номер>`; см. [локальные проверки и логи](../agents/diagnostics.md#локальные-проверки-и-логи)). Команда периодически перепроверяет фактический статус через `gh run view`, пишет детали в `.local/ci-watch.log` и показывает этапы и итоговую сводку, поэтому не зависит от сетевых сбоев `gh run watch` (например, TLS-таймаута или `unexpected EOF`). Если ожидание завершилось кодом 1, проверьте сводку и `gh run view <id> --log-failed` или `mise run release-status`.
4. После деплоя проверьте `mise run release-status`: последний релиз содержит `images.txt`, черновиков нет, запуски `Выпуск` и `Продакшен` — `success`, предупреждения о расхождении локальной версии нет. Затем выполните `mise run production-status` (публичные проверки, а при заданных smoke-секретах — и изолированный аккаунт); дополнительно можно проверить `gh release view <тег>` и `curl -fsS https://fiiiiig.mooo.com/api/health`.
5. После слияния релизного PR дождитесь завершения выпуска и деплоя: production workflow запускается автоматически из workflow выпуска.

**Слияние релизного PR запускает публикацию.** [Сценарий выпуска](../../.github/workflows/release.yml) создаёт тег и черновик, проверяет точный коммит, его принадлежность к `main` и совпадение версии с тегом. После проверок он отправляет три приватных образа в GHCR, повторяя отправку каждого образа не более трёх раз, и прикрепляет к черновику файл `images.txt` с дайджестами. Перед отправкой и при повторе проверяются метки версии, коммита и сервиса, а подтверждённые дайджесты из `images.txt` черновика переиспользуются. Тег в реестре с другим дайджестом или метками отклоняется без перезаписи. Пока подтверждены не все три образа, черновик не публикуется. При ошибке сохраняется артефакт диагностики выпуска без секретов. Только после этого GitHub Release становится доступен для [обновления](deployment.md#обновления).

Если публикация прервалась и черновик с тегом уже создан, устраните причину и запустите «Выпуск MintyFlow» вручную из `main`, указав тег черновика. Повторный запуск проверяет тот же коммит, переиспользует подтверждённые дайджесты и продолжает публикацию с недостающего образа. Не перемещайте тег и не публикуйте черновик вручную.

Для разработки запустите `mise run dev` и откройте `http://127.0.0.1:4174`. Используется отдельный проект Compose `mintyflow-dev` с собственными томами. При изменении исходников клиента или сервера Compose пересобирает соответствующий контейнер. После изменения миграций остановите команду и запустите заново. Для остановки без удаления данных выполните `docker compose -p mintyflow-dev -f compose.yaml -f infrastructure/compose/compose.dev.yaml down`.

Для проверки кода вне Docker и для запуска браузерного теста потребуются Node.js 24 и pnpm версии из корневого `package.json`. Из корня репозитория выполните

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec playwright install chromium
pnpm e2e
```

Для использования установленного Chrome можно вместо загрузки Chromium задать переменную окружения `PLAYWRIGHT_CHANNEL=chrome`. Перед запуском Docker-сценариев пересобираются `setup`, `api`, `web` и `migrate`. Playwright запускает проект `mintyflow-e2e` на `http://localhost:14173` с временной базой и останавливает его после теста. В параллельных worktree используйте `mise run e2e -- <аргументы Playwright>`: обёртка выбирает уникальный проект Compose (`mintyflow-e2e-<slug ветки>-<суффикс>`) и свободный локальный порт, экспортирует `MINTYFLOW_E2E_PROJECT` и `MINTYFLOW_E2E_PORT` в Playwright и сохраняет код выхода. Например, `mise run e2e -- e2e/ux-scale.spec.mjs -g "увеличение текста" --reporter=line`. Явные `MINTYFLOW_E2E_PROJECT` и `MINTYFLOW_E2E_PORT` остаются запасным вариантом override, например `MINTYFLOW_E2E_PROJECT=mintyflow-e2e-$USER MINTYFLOW_E2E_PORT=15173 pnpm e2e`; адрес `http://localhost:15173` подставится в браузер и API автоматически. Команды `pnpm e2e` и `mise run test-e2e` сохраняют фиксированные значения по умолчанию для CI и не меняют `e2e/config.mjs`. Проверка Passkey использует виртуальный аутентификатор. Для исправления форматирования выполните `pnpm format` и просмотрите изменения. Корневые `prelint`/`pretypecheck` автоматически генерируют Prisma-клиент, если он отсутствует или устарел; вручную после изменения схемы его можно создать через `pnpm --filter @mintyflow/api exec prisma generate`.

### Отдельные браузерные сценарии

Сценарии разделены на независимые файлы в `e2e`. Общие фикстуры пользователя и портфеля находятся в `e2e/fixtures.mjs`: каждый тест получает уникальную почту и собственный портфель, а общие входные данные создаются через API. Перед сценариями проект `setup` выполняет `e2e/first-admin.spec.mjs` и создаёт администратора для выдачи приглашений; при запуске отдельного файла Playwright автоматически запускает эту зависимость.

Правила ожиданий в e2e: навигацию по Settings выполняйте через `openSettingsSection(page, 'Раздел')` из `e2e/fixtures.mjs` — helper сам обрабатывает кнопку «К разделам» на мобильном; ждите исчезновения формы или появления заголовка нужного раздела, а не общего email в топбаре; после смены PIN или синхронизации очереди перед офлайн-reload ждите событие `mintyflow-sync` (или исчезновение индикатора вместе с событием), а не только серверный poll.

Каждый файл можно запускать отдельно:

```sh
pnpm exec playwright test e2e/login.spec.mjs
pnpm exec playwright test e2e/portfolios.spec.mjs
pnpm exec playwright test e2e/accounts.spec.mjs
pnpm exec playwright test e2e/operations.spec.mjs
pnpm exec playwright test e2e/calendar.spec.mjs
pnpm exec playwright test e2e/credits.spec.mjs
pnpm exec playwright test e2e/analytics.spec.mjs
pnpm exec playwright test e2e/exchange.spec.mjs
pnpm exec playwright test e2e/december.spec.mjs
pnpm exec playwright test e2e/pwa.spec.mjs
pnpm exec playwright test e2e/mobile.spec.mjs
pnpm exec playwright test e2e/picker.spec.mjs
pnpm exec playwright test e2e/security.spec.mjs
pnpm exec playwright test e2e/admin.spec.mjs
pnpm exec playwright test e2e/telegram.spec.mjs
```

Отдельный тест внутри файла запускается через `pnpm exec playwright test e2e/accounts.spec.mjs -g "archives and restores"`, а `pnpm exec playwright test --project=setup` запускает только первичную регистрацию администратора. В параллельных worktree те же аргументы передавайте обёртке: `mise run e2e -- e2e/ux-scale.spec.mjs -g "увеличение текста" --reporter=line` — она изолирует проект Compose и порт без ручных переменных окружения. Проверки адаптивности выполняются для ширины 390 и 1440 px.

При изменении мобильной вёрстки запускайте вместе `e2e/mobile.spec.mjs` и `e2e/home.spec.mjs`: на 320×568 проверяется видимость обоих показателей над нижним меню, а шрифт Linux может перенести подпись и увеличить высоту карточки. После добавления вертикальных отступов проверяйте запас по высоте, а не только прохождение локального прогона на Windows.

### Визуальные эталоны

`e2e/visual.spec.mjs` проверяет главный экран, операции, счета, календарь, аналитику и форму операции в светлой и тёмной темах для размеров 375×812, 390×844, 768×1024 и 1440×900. Кроме сравнения снимков тест проверяет доступность навигации и основных действий, активацию вкладок с клавиатуры, контраст текста в обычном и наведённом состоянии и отсутствие горизонтального переполнения. Эталоны лежат в `e2e/visual.spec.mjs-snapshots/` и зависят от платформы, поэтому для CI их нужно обновлять в Linux-окружении, а не сравнивать снимки, снятые в Windows.

`e2e/journal-visual.spec.mjs` снимает Журнал действий в светлой и тёмной темах на 1440×900, 1024×768 и 390×844; его эталоны лежат в `e2e/journal-visual.spec.mjs-snapshots/`. Перед снимком тест стабилизирует даты, диапазоны периода, идентификаторы и устройство в ответе `/api/audit`, поэтому эталоны не зависят от даты запуска.

`e2e/settings-visual.spec.mjs` снимает раздел «Аккаунт» настроек в светлой и тёмной темах на 1440×900 и 390×844 (`e2e/settings-visual.spec.mjs-snapshots/`), а `e2e/settings-ui.spec.mjs` проверяет геометрию контролов и отсутствие переполнения во всех разделах настроек.

Запуск и обновление эталонов на своей платформе:

```sh
pnpm run visual
pnpm run visual:update
pnpm exec playwright test e2e/journal-visual.spec.mjs
pnpm exec playwright test e2e/journal-visual.spec.mjs --update-snapshots
pnpm exec playwright test e2e/settings-visual.spec.mjs
pnpm exec playwright test e2e/settings-visual.spec.mjs --update-snapshots
```

Чтобы не перегенерировать весь набор и не откатывать неотносящиеся PNG, обновляйте Linux-эталоны точечно через переменные `MINTYFLOW_VISUAL_SCREEN`, `MINTYFLOW_VISUAL_VIEWPORT` и `MINTYFLOW_VISUAL_THEME` (можно список через запятую):

```powershell
$env:MINTYFLOW_VISUAL_SCREEN = 'accounts'
$env:MINTYFLOW_VISUAL_VIEWPORT = '768x1024'
$env:MINTYFLOW_VISUAL_THEME = 'light'
mise run e2e-linux -- e2e/visual.spec.mjs -g "visual screens 768x1024 light" --update-snapshots=all
```

Без `MINTYFLOW_VISUAL_SCREEN` обновляются также снимки главной; после обновления всё равно просматривайте `git status`.

Для Linux-эталонов на default-ветке есть workflow [«Эталоны MintyFlow»](../../.github/workflows/visual-baselines.yml). Команда ниже запускает его, ждёт завершения, скачивает артефакт, проверяет совпадение SHA из `linux-baselines-sha.txt` с локальным `HEAD` и копирует только `*-linux.png` в три каталога эталонов, печатая изменённые файлы:

```sh
mise run visual-baselines
```

По умолчанию workflow снимает эталоны с текущего коммита `HEAD`. При необходимости удалённую ветку или SHA можно указать через `--ref` (`mise run visual-baselines -- --ref opencode/your-branch`), но артефакт всё равно должен совпадать с локальным `HEAD` — иначе команда завершится ошибкой. Перед запуском изменения должны быть отправлены в ветку. После копирования просмотрите `git diff --stat` и изменённые PNG; обновляйте снимки только после осознанного изменения интерфейса или шрифтов, а не для маскировки регрессии. Для одного размера или темы используйте `-g`, например `pnpm exec playwright test e2e/visual.spec.mjs -g "390x844 dark"`.

При изменении интерфейса обновляйте Linux-эталоны в том же PR или отдельным PR сразу после слияния UI-изменений. Пока эталоны не обновлены, не сливайте следующие UI-PR. Слияние релизного PR запускает публикацию и автоматический деплой; дождитесь их завершения, прежде чем сливать следующие PR, чтобы статусы выпуска и продакшена было проще проверять. Порядок ручного повтора описан в [docs/production.md](../production.md#политика-выпуска).

### UX-аудит и замеры интерфейса

Для аудита и проверки размеров контролов и шрифтов, контраста и переполнения используйте готовые инструменты, а не разовые сканеры:

- `docs/ux-audit/measure.mjs` — `measure()` (цели <44/<24 px, шрифты, переполнение, перекрытия) и `contrastSamples()` для расчёта контраста WCAG; модуль проверяется `node --test docs/ux-audit/measure.test.mjs`;
- `e2e/ux-scale.spec.mjs` — шкала контролов, 10 ширин × 2 темы, плотности `normal`/`compact`/`roomy`, переходы брейкпоинтов и увеличение текста 150/200%;
- `e2e/accessibility.spec.mjs` — автоматический скан `axe-core` (WCAG 2.1/2.2 AA) основных экранов и диалогов в обеих темах;
- `e2e/ux-matrix-audit.spec.mjs` и `docs/ux-audit/matrix-csv.mjs` — повторяемая матрица состояний и сборка CSV;
- `docs/ux-audit/legacy-css-inventory.md` — инвентаризация брейкпоинтов, размеров, типографики и принятых исключений.

Запускайте профильные сценарии через `mise run e2e -- e2e/ux-scale.spec.mjs -g "увеличение текста" --reporter=line`. Методика, матрица покрытия и остаточные ограничения — в [отчёте](../ux-audit/2026-12-22/ux-improvement-report-2026-12-22-v2.md) и [аудите v2](../ux-audit/2026-12-22/ux-audit-2026-12-22-v2.md); новые находки фиксируйте в `docs/ux-audit/` со ссылкой на конкретный сценарий или замер.

### Ручная проверка с экранным диктором

Перед каждым крупным выпуском обязательно пройдите этот чек-лист. Для каждой строки [поэкранной матрицы](../ux-audit/2026-12-28/accessibility.md) отдельно запишите фактическую речь и результат на каждой платформе или причину пропуска. Открытые риски перенесите в описание выпуска.

Проведите два отдельных прогона на тестовом портфеле с отключёнными подсказками. В Windows запустите NVDA с Firefox, в macOS включите VoiceOver через Command+F5 и навигацию по ссылкам клавишей Tab в Safari.

1. Перезагрузите главную, нажмите Tab. Диктор должен назвать ссылку «Перейти к содержимому». Нажмите Enter и проверьте, что следующий Tab попадает в содержимое, пропуская меню.
2. Найдите заголовок экрана через H в режиме обзора NVDA или ротор VoiceOver (Control+Option+U). Откройте аналитику, календарь и настройки. Проверьте порядок заголовков, названия кнопок и объявление активного пункта.
3. Откройте добавление операции. Пройдите форму через Tab и Shift+Tab, вызовите ошибку обязательного поля. Проверьте озвучивание метки и ошибки, удержание фокуса в диалоге и возврат на кнопку после Escape.
4. Войдите со вторым фактором, исправьте неверный код. Пройдите знакомство и закройте экскурсию. На доверенном устройстве без сети проверьте ошибку PIN и повторную разблокировку. Диктор должен назвать поле и ошибку без чтения секретов.
5. Откройте день календаря, проверьте дату и события. Закройте панель через Escape и проверьте возврат на тот же день.
6. Откройте счёт и его настройки. Переключите вкладки стрелками, измените поле и попробуйте уйти. Проверьте чтение предупреждения и последствия ухода, начальный фокус на «Остаться», сохранность черновика после Escape и возврат к счёту в списке. Закройте общие настройки и найдите фокус на кнопке профиля.
7. Импортируйте тестовую выписку с профилем. Сверьте название профиля, дубли и возврат к выбору файла. В операции примените подсказку и проверьте заполненные значения. Скопируйте месяц конвертов, отмените, затем сохраните шаблон и проверьте сообщение и возврат фокуса.
8. На Главной и в аналитике прослушайте ориентир расходов, изменение относительно прошлого периода и темп конверта. Сверьте категорию, даты, суммы, направление изменения и прогноз исчерпания. Откройте расшифровку и проверьте фильтр операций.
9. Повторите навигацию с контрастной темой Windows или усиленным контрастом macOS в обеих темах приложения. Проверьте суммы, статусы, значки, фокус, выбранные элементы и границы полей. Убедитесь, что смысл понятен без цвета.

В PR запишите SHA, версии ОС, браузера и диктора, результат каждого шага и расхождения с фактической речью. Для недоступной платформы укажите «не проверено». Прогон axe и эмуляция контраста в Chromium не подтверждают работу диктора.

### Краткий вывод проверок

`pnpm check:fast --quiet` запускает те же восемь шагов, что и `pnpm check:fast`. В терминале видны время каждого шага и итог. При первой ошибке выполнение останавливается с ненулевым кодом и выводит до 40 последних строк шага (до 4000 байт). Полный вывод обоих потоков сохраняется в отдельный файл `.local/checks/fast-*.log` на каждый запуск. Каталог исключён из Git. Старые логи можно удалять вручную.

### Локальный отчёт по токенам

```sh
mise run token-report
mise run token-report -- --from 2026-12-15 --to 2026-12-23
mise run token-report -- --json
```

По умолчанию отчёт охватывает сегодня и шесть предыдущих дней. Обе границы включены по местному времени. Можно указать только начало или только конец периода. Отбор идёт по времени события, включая работу в сессиях, начатых раньше.

- В таблицах показаны вход вне кеша (`input`), чтение из кеша (`cached`), выход (`output`) и рассуждения (`reasoning`). В Codex рассуждения входят в выход, в OpenCode отражены отдельно. Отчёт не рассчитывает стоимость.
- Для инструментов доступно число вызовов. Журналы не выделяют токены каждого инструмента. Терминал показывает до десяти сессий с максимальным входом вне кеша и десять самых частых инструментов. JSON содержит все строки.
- Учитываются рабочие каталоги с компонентом пути `MintyFlow` без учёта регистра. Источники — `~/.codex/sessions` (можно задать `CODEX_HOME`) и `~/.local/share/opencode/opencode.db` (можно задать `OPENCODE_DB` или `XDG_DATA_HOME`). Для OpenCode используется схема `session_v2` и режим только для чтения. Отсутствующий источник отмечается предупреждением. Тексты переписки и команд в отчёт не включаются.

## Финансовая модель

Для `packages/core` применяется TDD. Сначала пишется тест, воспроизводящий правило или ошибку. После проверки, что он падает по ожидаемой причине, реализуется расчёт и выполняется рефакторинг. Целевое покрытие строк, ветвей и функций финансового ядра — не менее 95%; пороги проверяются командой теста.

Для отдельного запуска выполните `pnpm --filter @mintyflow/core build`, затем `pnpm --filter @mintyflow/core test`. Тесты контрактов и веб-клиента запускаются командами `pnpm --filter @mintyflow/contracts test` и `pnpm --filter @mintyflow/web test`. Первая команда также нужна перед локальной проверкой типов API после изменения ядра. В Docker команда `mise run test` выполняет обе проверки и останавливается, если покрытие строк, ветвей или функций ниже 95%. Суммы в PostgreSQL и ядре представлены целым числом копеек. Через JSON они передаются десятичными строками без потери точности.

Проверять частичные платежи, льготные периоды, погашения и повторные снятия, внутридневные разрывы, переносы с выходных, високосные годы, изменения флагов с выбранной даты, округление и отсутствие двойного учёта.

Инварианты для отдельных проверок

- Перевод между двумя учитываемыми в капитале счетами сохраняет чистый капитал до вычета комиссий и процентов.
- Сумма подтверждений и оставшейся части плана не дублирует исходную операцию в прогнозе.
- Минимум за период учитывает каждое промежуточное состояние, даже если итог дня положительный.

Первый сквозной пример описан в [календаре](../features/calendar.md#проверочный-пример).

### Проверка установки

Перед работой в незнакомом окружении выполните `mise run doctor`: команда ничего не изменяет и не выводит секреты. Для полного набора локальных проверок используйте `mise run check` (браузерные сценарии запускаются отдельно командой `mise run e2e -- <аргументы>`; `mise run test-e2e` и `pnpm e2e` сохраняют фиксированные значения по умолчанию). Команды можно запускать из чистого клона: `doctor` требует только Git, Node.js и mise, а `check` поднимает зависимости в контейнерах.

`mise run test-local` проверяет запущенную на `http://127.0.0.1:4173` установку: доступность API и PostgreSQL, версию из `version.txt`, статику интерфейса, манифест и service worker PWA, а также создаёт временный портфель, проверяет прогноз и удаляет его. На чистой установке с открытой регистрацией скрипт сам создаёт временного пользователя. Если регистрация уже закрыта, задайте изолированную учётную запись без второго фактора через `MINTYFLOW_SMOKE_EMAIL` и `MINTYFLOW_SMOKE_PASSWORD` (см. `.env.example`).

`mise run release-status` показывает последний опубликованный релиз и черновики, наличие `images.txt`, последние запуски «Выпуск MintyFlow» и «Продакшен MintyFlow», а также локальный `version.txt` и HEAD; в отдельной worktree со слитой веткой команда подсказывает ожидаемое расхождение и путь к основной копии для обновления. `mise run production-status` дополнительно выполняет проверки продакшена. `mise run backup-verify` берёт самый свежий архив из `MINTYFLOW_BACKUP_DIR` (по умолчанию `./backups`), либо имя архива после `--`, и проверяет расшифровку и восстановление во временной базе; параметр `--max-age-hours N` дополнительно отклоняет устаревший архив.

`mise run test-production` выполняет те же проверки для `https://fiiiiig.mooo.com`: сертификат и срок его действия, перенаправление HTTP на HTTPS, API, БД, версию, интерфейс, PWA и финансовый сценарий. Учётная запись из переменных `MINTYFLOW_SMOKE_EMAIL` и `MINTYFLOW_SMOKE_PASSWORD` должна быть отдельной и не содержать реальных финансовых данных; временный портфель удаляется в конце проверки. Для строгого требования входа добавьте `-- --require-auth`. В рабочем процессе продакшена эти переменные передаются из секретов окружения `production`; без них после развёртывания проверяются только публичные компоненты.

## Доставка

При выпуске версии публикуются приватные образы `ghcr.io/deniskelin/mintyflow-web:<версия>`, `ghcr.io/deniskelin/mintyflow-migrate:<версия>` и `ghcr.io/deniskelin/mintyflow-api:<версия>`. Сохраняется вариант локальной сборки из исходников без доступа к GHCR. Обновление установленного приложения запускает владелец сервера командой `mise run update`.
