# Диагностика для агентов

Краткий справочник по типичным сбоям и безопасным проверкам. Подробные процедуры остаются в [разработке](../guides/development.md), [развёртывании](../guides/deployment.md) и [продакшене](../production.md); здесь — навигация по ним и особенности Windows, Git, pnpm, Prisma, SSH, GHCR и Release Please.

## Безопасная диагностика

- Не выводите содержимое `.env`, `secrets/`, `mintyflow.key`, `backup.key`, `admin.password`, ключей TOTP и PIN, cookie, GitHub-токенов, `MINTYFLOW_DEPLOY_KEY`, `MINTYFLOW_HOST_KEY` и паролей реестров. В пересказе заменяйте значения на `<REDACTED>`.
- `docker compose config` без `--quiet` подставляет значения переменных окружения в вывод. Для проверки синтаксиса используйте `docker compose ... config --quiet`, а результат с секретами не копируйте в Issues, PR и чат.
- Не удаляйте тома (`down -v`), не пересоздавайте ключи, не двигайте теги, не публикуйте черновик релиза вручную и не запускайте миграции на продакшене. Для продакшена действия выполняются по [production.md](../production.md), обычно владельцем сервера или через GitHub Actions.
- Локальные команды не должны указывать на продакшен. Проекты Compose различаются: `mintyflow` — локальная установка, `mintyflow-dev` — разработка, в CI тесты используют уникальный `mintyflow-test-<run_id>-<attempt>-<job>` (локально `mise run test`/`lint` по умолчанию использует `mintyflow-test-<хеш worktree>`, переопределяется `MINTYFLOW_TEST_PROJECT`), `mintyflow-e2e` — браузерный тест по умолчанию (`mise run e2e -- ...` выбирает уникальный `mintyflow-e2e-<slug>-<суффикс>` и свободный порт), `mintyflow-restored` — проверка восстановления. Продакшен живёт в `/opt/mintyflow-production` и обновляется только workflow.
- При сбое сначала сохраните журналы и вывод команды, затем устраняйте причину. Не маскируйте ошибку отключением проверок безопасности.

## Две среды

| Среда | Где описана | Запуск и адрес | Как обновляется |
|---|---|---|---|
| Локальная | [README](../../README.md), [deployment.md](../guides/deployment.md), [development.md](../guides/development.md) | `mise run up` → `http://127.0.0.1:4173`; `mise run dev` → `http://127.0.0.1:4174` | Вручную локальными командами `mise run build`, `mise run up`, `mise run https` |
| Продакшен | [production.md](../production.md) | `https://roymax.twilightparadox.com`; сервер `/opt/mintyflow-production` | Только после успешного стабильного релиза workflow [«Продакшен MintyFlow»](../../.github/workflows/production.yml); окружение GitHub `production` допускает только `main` |

Локальная сборка из исходников не требует GHCR. Продакшен использует только опубликованные приватные образы по дайджестам из `images.txt`; пуш в ветку, тег, черновик или предварительная версия его не переключают. Изменения в `main` сами на продакшен не попадают.

## Проверка окружения агента

После `git fetch origin main` выполните `mise run agent-doctor`. Команда только читает локальное состояние. Она показывает инструменты в PATH, ветку и тип рабочей копии, изменения, SHA базы, различия инструкций между HEAD и базой, [статус скиллов](skills.md). Если команда отсутствует в старой ветке, выполните `git diff --name-only HEAD origin/main -- AGENTS.md docs/agents/`. Прочитайте изменённые инструкции через `git show origin/main:<путь>`, сопоставьте с локальными правками. Удалённые документы проверьте через diff. Переключать ветку ради чтения не требуется. При недоступной базе явно укажите, что актуальность не подтверждена.

## Windows Git и worktree

- [Выбор копии и обновление базы](../../AGENTS.md#начало-работы). Из связанной worktree скрипт создаёт копию в `.worktrees` внешней рабочей области. При ручном создании после fetch используйте `git worktree add .worktrees/my-task -b codex/my-task origin/main` с префиксом своего харнесса. Освободите активную копию перед [очисткой](../ops/p0-worktrees.md).
- Если ветка с незакоммиченными изменениями прошлой задачи отстаёт от `origin/main`, перед новой задачей зафиксируйте изменения и перебазируйте ветку. Визуальные эталоны обновляйте после rebase; разрешение конфликтов `*-linux.png` описано в [визуальных эталонах](../guides/development.md#визуальные-эталоны).
- `.env` не входит в Git и отсутствует в новой worktree. Если основная копия использует зеркала, перенесите в `.env` worktree только несекретные `NODE_IMAGE`, `CADDY_IMAGE`, `NPM_REGISTRY`, `PRISMA_ENGINES_MIRROR`; не копируйте секреты, `COMPOSE_PROFILES` и пароли.
- В репозитории действует `.gitattributes`: `* text=auto eol=lf` и `*.cmd text eol=crlf`. Скрипты `*.sh`, `Dockerfile`, YAML и документация должны оставаться с LF. Не включайте глобальный `core.autocrlf=true` ради обхода проблемы. Если Git показывает изменёнными файлы из-за переводов строк, проверьте `git diff --check` и при необходимости переиндексируйте конкретные файлы через `git add --renormalize <файл>`; не переформатируйте весь репозиторий.
- В Git Bash и PowerShell указывайте пути в кавычках, если в них есть пробелы. В Bash-скриптах используйте прямые слеши. Примеры с `export` из документации выполняйте в Bash; в PowerShell переменные задаются через `$env:ИМЯ = "значение"`. В PowerShell нет `grep`: используйте `git grep`, `Select-String` или встроенный инструмент поиска агента. Также в PowerShell нет heredoc (`python - <<'PY'`), `printf` и префикса `VAR=value команда`: сохраняйте heredoc-скрипт временным файлом, строки выводите через `Write-Output`/`Set-Content`, а окружение задавайте через `$env:ИМЯ`. PowerShell не раскрывает маски в аргументах native-команд (`rg ... apps/web/src/*.css`, `Select-String -Path apps/web/src/*.tsx` падают с «Синтаксическая ошибка в имени файла»): передавайте `rg -g '*.css' шаблон apps/web/src` или `Get-ChildItem -Recurse -Filter '*.tsx' | Select-String ...`. Каталог `.local` в новой worktree создаётся командой `mise run worktree`.
- При ошибке `Filename too long` включите длинные пути (`git config --system core.longpaths true` или `git config core.longpaths true` в репозитории) и по возможности размещайте worktree по более короткому пути.
- При ошибке `Directory not empty` или занятых файлах закройте редактор, Node.js и Docker-процессы. Чистый статус Git не гарантирует отсутствия важных игнорируемых файлов. Для новых временных копий есть [управляемая очистка после squash merge](../ops/p0-worktrees.md) с dry-run и сохранением каталогов с pnpm junctions. В новой worktree при необходимости подтвердите доверие к `mise.toml` через `mise trust mise.toml`.
- Если после удаления исчезла связь с Git, проверьте `git worktree list --porcelain`. Сохраните остатки до ручного разбора. Перед `git worktree prune` проверьте `git worktree prune --dry-run` и доступность всех дисков.
- В свежей worktree перед прямым `pnpm lint` корневой `prelint` сам генерирует Prisma-клиент и собирает `@mintyflow/core` и `@mintyflow/contracts`; если запускаете ESLint/TypeScript вручную в обход `pnpm lint`, сначала выполните `pnpm check:fast` или сборку этих пакетов.

## Перед открытием Pull Request

- Сделайте `git fetch origin`, проверьте `git log --oneline HEAD..origin/main` и при отставании выполните `git rebase origin/main` до открытия PR. После rebase заново запустите `pnpm lint` и `pnpm typecheck`: новые коммиты в `main` могли добавить код, не проходивший ваши строгие флаги.
- После открытия проверьте `gh pr view <номер> --json headRefOid,mergeable,mergeStateStatus`. `mergeable=MERGEABLE` подтверждает отсутствие конфликта. При `CONFLICTING` или `mergeStateStatus=DIRTY` разрешите конфликт, при `UNKNOWN` дождитесь пересчёта GitHub и повторите запрос. Для `BEHIND` обновите базу. При `BLOCKED`, `UNSTABLE` или `HAS_HOOKS` проверьте правила, ревью и результаты CI. Даже `CLEAN` сверяйте с обязательными проверками текущего SHA через `gh pr checks <номер> --required`.
- Изменения `Dockerfile`, `.dockerignore`, workspace-зависимостей или lockfile считаются проверенными только после реального `mise run lint`/`mise run test` или зелёного CI. Временные образы и локальные обходы не заменяют сборку Dockerfile: сетевые сбои Docker не отменяют проверку образа.
- Для проверки нового type-aware правила ESLint с `projectService` не используйте `eslint --stdin --stdin-filename` по несуществующему пути: project service отвечает `was not found by the project service` вместо проверки. Создайте временный файл внутри соответствующего `tsconfig` (например, `packages/contracts/src/__probe.ts`), запустите `pnpm exec eslint <файл>`, затем удалите его; не оставляйте временный файл в рабочем дереве и не коммитьте его.
- Для установки production-зависимостей API с workspace-пакетами используйте фильтр с зависимостями (`pnpm --filter "@mintyflow/api..." install ...`): обычный `--filter @mintyflow/api` не ставит зависимости `@mintyflow/contracts` (например, `zod`).

## Node.js, npm и pnpm

- В корне зафиксирован `packageManager: pnpm@11.25.0`. CI ставит его через `npm install --global pnpm@11.25.0` и запускает `pnpm install --frozen-lockfile --ignore-scripts`. Не смешивайте npm и pnpm в рабочем пространстве и не коммитьте `package-lock.json`.
- В свежей worktree, созданной `mise run worktree` или `mise run orca-child`, зависимости уже установлены автоматически. В копии без `node_modules` или после rebase с изменением `pnpm-lock.yaml` выполните `pnpm install --frozen-lockfile --ignore-scripts`. В `pnpm-workspace.yaml` включён `verifyDepsBeforeRun: error`, поэтому при устаревшем `node_modules` команды запуска и выполнения скриптов pnpm останавливаются с подсказкой установить зависимости вместо параллельного auto-install; не запускайте несколько pnpm-команд одновременно до завершения установки.
- Для локального браузерного теста нужны Node.js 24 и pnpm из `package.json`: `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm exec playwright install chromium`, затем `mise run e2e -- ...` (или `pnpm e2e` с фиксированными проектом `mintyflow-e2e` и портом `14173`). Вместо загрузки Chromium можно задать `PLAYWRIGHT_CHANNEL=chrome`.
- Если `pnpm` не найден, установите его командой выше, включите Corepack или добавьте `%LOCALAPPDATA%\mise\shims` в PATH после `mise use -g node@24.24.0` и `mise reshim`. Проверьте версии: `node --version` (ожидается 24 для e2e и проверок) и `pnpm --version` (11.25.0); `mise run doctor` показывает фактические пути `node`/`pnpm` и подсказку при их отсутствии.
- Если Node.js уже установлен через mise, но команда `node` не найдена в PATH, запускайте её через `mise exec node@24 -- node --version`; для локального Playwright используйте `mise exec node@24 -- node node_modules/@playwright/test/cli.js test ...` после установки зависимостей. Для штатных проверок предпочитайте контейнерные `mise run lint` и `mise run test`, а без Docker — `pnpm check:fast` / `mise run check-local`.
- Ошибка `ERR_PNPM_OUTDATED_LOCKFILE` означает, что `pnpm-lock.yaml` не соответствует `package.json`. Если зависимости не менялись намеренно, не обновляйте lockfile вслепую. Если менялись — обновите его штатно и закоммитьте вместе с изменениями.
- При проблемах с загрузкой пакетов и образов в Docker задайте зеркала в `.env`: `NPM_REGISTRY`, `NODE_IMAGE`, `CADDY_IMAGE`, `PRISMA_ENGINES_MIRROR` (см. [локальную сборку](../guides/deployment.md#локальная-сборка)). Учётные данные в параметры сборки не передавайте.
- Если обновление или загрузка не проходит из-за сети, повторите попытку через HTTP-прокси `18.11.11.2:7890`: задайте `HTTP_PROXY=http://18.11.11.2:7890` и `HTTPS_PROXY=http://18.11.11.2:7890` (при необходимости `ALL_PROXY=http://18.11.11.2:7890`). Для Docker настройте прокси в Docker Desktop/daemon или передайте его параметрами сборки. Прокси не отменяет проверки безопасности и не используется для обхода доступа к данным.

## Сеть, прокси и Docker

- Прокси для загрузок: `http://18.11.11.2:7890`. В PowerShell задайте `$env:HTTP_PROXY = 'http://18.11.11.2:7890'` и `$env:HTTPS_PROXY = 'http://18.11.11.2:7890'` (в Bash — `export HTTP_PROXY=... HTTPS_PROXY=...`), при необходимости `ALL_PROXY`; локальные адреса `localhost,127.0.0.1,::1,host.docker.internal` добавьте в `NO_PROXY`.
- Для Docker настройте прокси в Docker Desktop/daemon или задайте `HTTP_PROXY`/`HTTPS_PROXY` в shell: compose автоматически передаёт их как build-аргументы для `setup`, `checks`, `test`, `api`, `web`, `migrate` и `browser`; healthcheck `web` вызывает `wget -Y off`, поэтому прокси не мешает проверке `127.0.0.1`. `proxies.default` в `~/.docker/config.json` тоже допустим, но не обязателен. Не коммитьте конфиг и не печатайте секреты. Проверьте `docker info --format '{{.HTTPProxy}} {{.HTTPSProxy}}'` и строку `Docker proxy` в `mise run doctor`.
- В тестовом Compose сервис `setup` собирается из одноимённой стадии Dockerfile. Отдельная загрузка образа для запуска этого сервиса не нужна. Если реестр недоступен, задайте `NODE_IMAGE` с именем локального базового образа Node 24. Для остальных стадий могут потребоваться кэш или доступ к сети.
- Если `mise run test`/`lint` или `docker compose -p ... build` падает с `ECONNRESET` или `fetch failed` на `registry.npmjs.org`/`binaries.prisma.sh`, экспортируйте `HTTP_PROXY`/`HTTPS_PROXY` в shell (например, `http://18.11.11.2:7890`) и повторите команду: compose передаст их в сборку автоматически. Для прямого `docker build` вне compose при необходимости добавьте `--build-arg HTTP_PROXY=... --build-arg HTTPS_PROXY=...`. Не заменяйте проверку Dockerfile временными образами и локальными обходами.

## Prisma

- Схема: `apps/api/prisma/schema.prisma`, миграции: `apps/api/prisma/migrations/`, конфигурация: `apps/api/prisma.config.ts`. Клиент генерируется в `apps/api/src/generated/prisma` и игнорируется Git.
- Перед `pnpm lint` и `pnpm typecheck` скрипт `prepare-api.mjs` запускает `prisma generate`, если клиент отсутствует или изменилось содержимое `apps/api/prisma/`, `apps/api/prisma.config.ts` либо `apps/api/package.json`. После успешной генерации скрипт сохраняет хеш рядом с клиентом.
- При сбое генерации выполните `pnpm --filter @mintyflow/api exec prisma generate` для диагностики и повторите `pnpm prepare:api`. В Docker клиент создаётся при сборке стадии `migration`.
- `mise run test` применяет миграции на чистой PostgreSQL и проверяет отсутствие расхождений схемы с миграциями (`migrate diff`). Новые миграции добавляйте только против одноразовой локальной или тестовой базы; на продакшене миграции применяет контейнер migrate в рамках workflow.
- На Windows ошибка `EPERM` при перезаписи `query_engine-windows.dll.node` обычно означает, что файл занят запущенным Node.js, API, тестами или редактором. Остановите эти процессы и повторите генерацию.
- `P1001` (нет подключения к базе) внутри контейнеров означает неверный хост или незапущенную базу; используйте имя сервиса `db` из Compose, а не `localhost`. Ошибки загрузки движков Prisma решаются зеркалом `PRISMA_ENGINES_MIRROR`.
- Не запускайте `prisma migrate deploy` вручную на продакшене и не подключайте локальный `prisma migrate dev` к продакшен-базе.

## SSH и продакшен-деплой

- Workflow продакшена подключается к `mintyflow-deploy@roymax.twilightparadox.com` по порту `8341` с ключом из секрета `MINTYFLOW_DEPLOY_KEY` и закреплённым ключом хоста из `MINTYFLOW_HOST_KEY`. Проверка хоста включена (`StrictHostKeyChecking=yes`). Ключ на сервере ограничен принудительной командой `deploy`: интерактивная оболочка и доступ к Docker через этот ключ невозможны по замыслу. У агента нет локального SSH-доступа к продакшену: не подбирайте ключи из `~/.ssh`, используйте `mise run release-status` и GitHub Actions (`preflight`/`production.yml`), а синхронизацию комплекта выполняет владелец сервера.
- Первая безопасная проверка — запуск workflow [«Продакшен MintyFlow»](../../.github/workflows/production.yml) из `main` с параметром `preflight`. Он проверяет SSH, PostgreSQL и соответствие серверных файлов ветке `main` без установки.
- `Permission denied (publickey)`: секрет отсутствует, не совпадает с ключом на сервере или повреждён переносом строк. Проверьте наличие секретов в настройках репозитория и окружения `production`, не выводя значения.
- `Host key verification failed` или `REMOTE HOST IDENTIFICATION HAS CHANGED`: остановитесь и сверьте закреплённый ключ хоста с сервером. Не отключайте `StrictHostKeyChecking` и не подменяйте ключ наугад.
- Таймаут или отказ соединения на порту `8341`: проверьте доступность сервера и firewall; изменение порта или ключей — инфраструктурное изменение, а не обход диагностики.
- Ошибка соответствия серверных файлов: сравните ожидаемый и установленный SHA из журнала preflight, затем синхронизируйте комплект по [production.md](../production.md#синхронизация-конфигурации), не снимая блокировку `deploy.lock` и не обходя проверку контрольной суммы.
- Сбой обновления или миграции: следуйте [ручному восстановлению](../production.md#ручное-восстановление). Не запускайте старый API на изменённой схеме и не перемещайте теги.

## GHCR и приватные образы

- Релиз публикует три приватных образа: `ghcr.io/deniskelin/mintyflow-web:<версия>`, `ghcr.io/deniskelin/mintyflow-migrate:<версия>`, `ghcr.io/deniskelin/mintyflow-api:<версия>`. К GitHub Release прикрепляется `images.txt` с тремя строками дайджестов `ghcr.io/deniskelin/mintyflow-<service>@sha256:...`.
- Продакшен и `mise run update` забирают образы по дайджестам. Для ручной загрузки опубликованных образов (`compose.images.yaml`) нужен `docker login ghcr.io` с токеном, у которого есть только чтение пакетов (`read:packages`). Не используйте на сервере токен с правом записи и не печатайте токен в командах и логах.
- `unauthorized`, `denied` или `manifest unknown`: проверьте, что вход в `ghcr.io` выполнен под нужным пользователем, у токена есть `read:packages`, пакеты остаются приватными, а версия есть в стабильном Release. Для `mise run update` также нужен авторизованный GitHub CLI с доступом к репозиторию.
- Ошибка публикации о видимости пакета означает, что пакет перестал быть приватным или проверка прав не прошла. Публикация намеренно прерывается; владелец должен вернуть приватную видимость до повтора.
- Если в Release нет `images.txt` или в нём не три строки, релиз не завершён. Не составляйте файл вручную и не меняйте дайджесты: устраните причину и повторите workflow выпуска по черновику.
- Без GHCR локальная установка собирается из исходников: `mise run build`, затем `mise run up`.

## Release Please и выпуск

- После изменений в `main` [Release Please](../../.github/release-please-config.json) обновляет релизный PR по Conventional Commits. Файлы `.github/.release-please-manifest.json` и `version.txt` должны совпадать с тегом `vX.Y.Z`. Заголовок PR проверяется workflow [«Проверки MintyFlow»](../../.github/workflows/checks.yml).
- Проверки релизного PR и требования к `RELEASE_PLEASE_TOKEN` описаны в [политике выпуска](../production.md#политика-выпуска). Дождитесь зелёных `checks` и `docs` перед слиянием: `mise run release-status` показывает наличие секрета и состояние проверок релизного PR; `merge-pr` подсказывает про `RELEASE_PLEASE_TOKEN`, если обязательные проверки отсутствуют или находятся в `action_required`. `release.yml` дополнительно запускает `verify` на коммите тега в полном режиме.
- В настройках репозитория разрешён только squash-мерж (`squash_merge_commit_title=PR_TITLE`, `squash_merge_commit_message=BLANK`): один PR даёт один Convention-коммит в `main`, и release-please не дублирует запись в `CHANGELOG.md` из-за заголовка PR в теле merge-коммита. Слияние выполняйте через `mise run merge-pr -- <номер>` из основной копии или другой worktree (правила — в [p0-worktrees.md](../ops/p0-worktrees.md#безопасный-merge-любого-pr)); после релиза проверяйте, что новые записи журнала не продублированы. Если PR меняет файлы серверного комплекта `infrastructure/production/bundle.sh --list`, `merge-pr` остановит слияние до явного `--accept-production-sync` после согласования синхронизации с владельцем сервера. Заголовок PR определяет SemVer: `fix(...)` даёт патч, `feat(...)` — minor; переименуйте PR через `gh pr edit` до merge, если нужен другой тип релиза.
- Внутренние изменения tooling, CI, документации и e2e без влияния на runtime-код и продовые образы оформляйте `chore(...)`, `test(...)`, `ci(...)` или `docs(...)`: они не должны поднимать версию, запускать полный `verify` и деплой. `fix(...)`/`feat(...)` — для изменений, которые должны попасть в релиз (runtime, продовые конфиги/образы или явно запрошенный выпуск); если tooling-изменение всё же нужно выпустить, включите его в ближайший релиз или явно оговорите это. Подробнее — [выпуск версии](../guides/development.md#выпуск-версии).
- Статус выпуска и продакшена смотрите штатными командами: `mise run release-status` показывает последний релиз (и наличие `images.txt`), черновики, наличие секрета `RELEASE_PLEASE_TOKEN`, открытый релизный PR и состояние его проверок, статусы запусков `release.yml`/`production.yml`, предупреждение о расхождении локальной версии и отдельное предупреждение, если после последнего успешного деплоя изменился серверный комплект `infrastructure/production/`; в отдельной worktree со слитой веткой оно поясняет, что расхождение ожидаемо, и печатает путь к основной копии для `git -C ... pull --ff-only origin main`; `mise run production-status` добавляет проверку продакшена. Не собирайте те же сведения вручную через несколько `gh run list`/`gh run view`, а если локальная рабочая копия отстаёт от `origin/main`, сверяйте чек-лист выпуска с `git show origin/main:docs/guides/development.md`.
- Слияние релизного PR запускает [«Выпуск MintyFlow»](../../.github/workflows/release.yml): создаётся тег и черновик, проверяется точный коммит из `main` и совпадение версии, выполняются проверки, затем публикуются три образа, загружается `images.txt`, и только после этого черновик становится стабильным GitHub Release. После успешного выпуска workflow выпуска запускает продакшен через `workflow_dispatch` с тегом релиза.
- Перед публикацией `publish.mjs` синхронизирует тело GitHub Release с разделом `CHANGELOG.md` для версии тега, поэтому примечания к обновлению, добавленные в changelog (включая правки релизного PR), сохраняются в релизе; при необходимости их можно проверить через `gh release view <тег> --json body` и дополнить `gh release edit`.
- Если релизный PR не появляется, проверьте журнал workflow выпуска и разрешение Actions создавать Pull Request, а также соответствие коммитов Conventional Commits.
- Если публикация прервалась после создания черновика и тега, устраните причину и запустите «Выпуск MintyFlow» вручную (`workflow_dispatch`) из `main`, указав тег черновика. Повторный запуск проверяет тот же коммит. Не перемещайте тег и не публикуйте черновик вручную.
- Ручной запуск продакшена из `main` с последним опубликованным тегом допустим для повтора установки; теги и дайджесты установленного релиза менять нельзя.
- Черновик, предварительная версия и одинокий тег не обновляют продакшен.

## Локальные проверки и логи

- Длинные API/Playwright-команды направляйте в файл и читайте только хвост или ошибки: `pnpm --filter @mintyflow/api test:integration > .local/api-test.log 2>&1`, затем `Get-Content .local/api-test.log -Tail 80` или `Select-String -Path .local/api-test.log -Pattern 'FAIL|Error|AssertionError'`.
- Docker-сборки из `mise run e2e`, `e2e-linux` и `test` пишут полный журнал в `.local/docker-build.log`, а в консоль выводят только сводку и хвост при ошибке; для потокового вывода задайте `MINTYFLOW_BUILD_VERBOSE=1`.
- В Linux-контейнере `mise run e2e-linux` каталог `test-results` примонтирован из `.local/e2e-linux`: временные скриншоты Playwright сохраняйте в `test-results/...`, на хосте они появятся в `.local/e2e-linux/...`.
- В PowerShell не оборачивайте многоминутный Playwright в `... | Select-Object -Last N`: вывод буферизуется до конца процесса и создаёт впечатление зависания. Запускайте в файл с построчным выводом: `pnpm exec playwright test e2e/offline.spec.mjs --reporter=line > .local/e2e.log 2>&1`; сначала полезно прогнать точечный сценарий через `-g "..."`, затем полный набор.
- Для CI используйте `mise run github-log -- <run-id>` (скачивает логи упавших job в `.local/github-logs` с повторами и `GODEBUG=http2client=0`, запрашивает их с `--allow-escape-sequences` и очищает ANSI/управляющие последовательности перед записью и печатью хвоста) или `gh run view <run-id> --json jobs`; ожидание — `mise run watch-ci -- run <run-id>` или `mise run watch-ci -- pr <номер> --sha <ожидаемый-коммит>` с опциями `--interval 30`, `--timeout 1800`, `--log <путь>`. `--sha` не даёт принять устаревший head PR за новый коммит после push и завершается ошибкой, если head PR сменился после совпадения с ожидаемым SHA или не совпал с ним за 90 с (перезапустите команду с новым SHA), а для `run` сразу завершается ошибкой при несовпадении head. Полный журнал старта, изменений статусов и шагов, ошибок и финала пишется в `.local/ci-watch.log`, а в stdout видны смены этапов, их длительность с начала наблюдения, каждые пять минут долгого этапа — статус, в конце — SHA и итог. Для GitHub Actions в PR шаги берутся из API заданий. Если детали недоступны, остаётся статус проверки. При сбое в сводке указан известный упавший шаг, поэтому фоновый вывод не раздувает контекст. `watch-ci` периодически перепроверяет фактический статус через `gh run view`/`gh pr view`, переживает временные сетевые ошибки до таймаута и завершается с кодом 0 только при успехе. После `amend` или force-push остановите старый фоновый watcher и перезапустите наблюдение с новым SHA. Длинный релиз может идти дольше лимита ожидания; при таймауте или ошибке подтверждайте итог через `gh run view <id> --json status,conclusion,jobs` или `mise run release-status`. Не полагайтесь только на `gh run watch`: он может упасть по TLS-таймауту или с `unexpected EOF` при успешном workflow.
- Не выводите секреты, токены и содержимое `.env`; временные файлы и контейнеры удаляйте. Быстрый локальный контур без Docker — `pnpm check:fast` / `mise run check-local`, `mise run api-test-local` и `mise run e2e-local` (см. [разработку](../guides/development.md#быстрые-локальные-проверки-без-docker)). Для Playwright в параллельных worktree используйте `mise run e2e -- <аргументы>`: обёртка сама изолирует проект Compose и свободный порт.

## Разбор merge-конфликтов

- Сначала `git status --short` и список маркеров: `git grep -n -e '^<<<<<<<' -e '^=======$' -e '^>>>>>>>' -- <пути>`.
- Сравнивайте версии точечно: `git diff --cc -- <file>`, `git diff <base>..HEAD -- <file>`, `git diff <base>..origin/main -- <file>`; читайте только нужные диапазоны строк. Не выгружайте большие файлы целиком через `git show origin/main:<file>`, если достаточно diff или ограниченного чтения.
- После разрешения проверьте отсутствие маркеров, `git diff --check` и пробный `git merge-tree --write-tree HEAD origin/main` перед пушем.

## Частые сбои

| Симптом | Что проверить |
|---|---|
| В diff появилось много файлов из-за CRLF | `.gitattributes`, `git diff --check`, `git add --renormalize` для нужных файлов; не менять глобальный `core.autocrlf` |
| `mise run test` упал | Имя проекта напечатано в начале вывода (`Проект Compose: ...`); журналы: `docker compose -p <проект> -f compose.yaml -f infrastructure/compose/compose.test.yaml logs`; в CI проект `mintyflow-test-<run_id>-<attempt>-<job>`. Следующий запуск начнётся с чистой базы |
| Порт `4173` занят | Укажите другой `MINTYFLOW_PORT` в `.env` для локальной установки или остановите конфликтующий контейнер; порт `4174` у `mise run dev` фиксирован |
| Ошибка типов API после изменения схемы | Выполните `pnpm --filter @mintyflow/core build` и `pnpm --filter @mintyflow/api exec prisma generate` |
| 400 на `/api/auth/passkeys/enroll` при локальном запуске | `APP_ORIGIN` и адрес браузера должны быть `http://localhost:<порт>` или доменом, а не IP-адресом |
| 429 в `apps/api/test/integration/auth.test.ts` без Docker | Задайте env из `infrastructure/compose/compose.test.yaml`: `TEST_RATE_LIMIT_TOTAL=1000`, `TEST_CONFIRM_LIMIT=1000`, `CONTRACT_VALIDATION=1`; иначе 41 подтверждение превышает дефолтный общий лимит 60/мин |
| `mise run <задача>` пишет `no task <задача> found` | Новая задача из PR ещё не попала в `main`: запускайте её из worktree PR или напрямую `node infrastructure/checks/<script>.mjs ...`; в основной копии она появится после merge и `git pull --ff-only origin main` |
| Проверки релизного PR Release Please в `action_required` или не появились | `release-please-action` использует не `RELEASE_PLEASE_TOKEN`, а `GITHUB_TOKEN`: проверьте наличие и права секрета `RELEASE_PLEASE_TOKEN` по [политике выпуска](../production.md#политика-выпуска), затем запустите `mise run release-status` — он покажет секрет и состояние проверок релизного PR. После исправления обновите релизный PR push в `main`. Вручную можно одобрить запуск, но `workflow_dispatch` не закрывает обязательную проверку PR; `mise run merge-pr -- <PR>` подскажет причину, если проверки отсутствуют или в `action_required` |
| `gh` падает по TLS-таймауту, `unexpected EOF` или не скачивает логи CI | Задайте прокси (`HTTPS_PROXY`/`HTTP_PROXY` из [сети и прокси](#сеть-прокси-и-docker)) и `GODEBUG=http2client=0`; для логов упавших job используйте `mise run github-log -- <run-id>` (повторяет запросы и сохраняет файлы в `.local/github-logs`), для ожидания — `mise run watch-ci -- run <run-id>` или `mise run watch-ci -- pr <номер> --sha <коммит>` |
| Ошибка скачивания зависимостей или движков Prisma в Docker | Задайте `NPM_REGISTRY`, `NODE_IMAGE`, `CADDY_IMAGE`, `PRISMA_ENGINES_MIRROR` в `.env`; если сеть всё равно недоступна, повторите через прокси `18.11.11.2:7890` (`HTTP_PROXY`/`HTTPS_PROXY` или настройки Docker) |
| Docker build падает с `lease "<id>": not found` (BuildKit/buildx) | Известный баг BuildKit [moby/buildkit#7471](https://github.com/moby/buildkit/issues/7471): при параллельном bake и локальном кэше GC удаляет lease ленивого слоя. В CI образ BuildKit закреплён по дайджесту, а `infrastructure/checks/docker-build.mjs` при этой ошибке пересоздаёт эфемерный buildx builder перед повтором. Локально пересоздайте свой builder или повторите сборку; если ошибка осталась в CI, проверьте `.local/docker-build.log` и обновите закреплённый BuildKit после выхода исправления (moby/buildkit#7472) |
| Passkey не предлагается | Нужен HTTPS с доменным именем и корректный `WEBAUTHN_RP_ID`; см. [deployment.md](../guides/deployment.md#ключи-доступа-и-второй-фактор) |
| При добавлении ключа ошибка «Не удалось подтвердить ключ» после Face ID | Проверьте, нет ли уже ключа в списке «Безопасность» и в iCloud Keychain / менеджере паролей: Safari на iOS/iPadOS 26 отдаёт дубликат как `InvalidStateError` без подробностей. Интерфейс теперь различает дубликат с провайдером, отмену/таймаут, неподдерживаемый аутентификатор и устаревший challenge; если запрос `/api/auth/passkeys/register` не уходит, причина на стороне браузера |
| Не удаётся резервная копия или восстановление | Проверьте `mise run test-backup`, не удаляйте ключи и тома; см. [резервные копии](../guides/deployment.md#резервные-копии) |
| Preflight продакшена не проходит | Смотрите `gh run view <id> --log-failed`, сверяйте `docs/production.md`; не выводите секреты |
| `gh run watch` завершился `unexpected EOF` или по таймауту, хотя workflow идёт/успешен | Не считайте это вердиктом: используйте `mise run watch-ci -- run <id>` (он перепроверяет статус через `gh run view` и пишет детали в `.local/ci-watch.log`) или проверьте `gh run view <id> --json status,conclusion,jobs`/`mise run release-status` |
| `git worktree list` показывает `prunable` или `git worktree remove` не удаляет каталог | Проверьте регистрацию, занятые и игнорируемые файлы. Для управляемой копии следуйте [диагностике очистки](../ops/p0-worktrees.md#защита-и-ограничения). Избегайте рекурсивного удаления и массовой очистки записей других копий |
| Порт `14173` или проект `mintyflow-e2e` занят другим агентом | Сначала используйте `mise run e2e -- <аргументы>` — обёртка сама выберет уникальный проект и свободный порт. Ручные `MINTYFLOW_E2E_PROJECT` и `MINTYFLOW_E2E_PORT` для `pnpm e2e` остаются запасным вариантом; адрес и `APP_ORIGIN` подставятся автоматически |
| `mise run e2e-local` / `mise run api-test-local` пишет «Не найдена программа PostgreSQL «initdb»» | Установите PostgreSQL 17 и добавьте его bin в PATH или задайте `PG_BIN`; без локальной PostgreSQL запускайте браузерные сценарии через Docker: `mise run e2e -- <аргументы>` или `mise run e2e-linux -- <аргументы>`. `mise run doctor` показывает статус PostgreSQL 17 для локальных тестов |
| E2E `ux-scale` зелёный на Windows, но падает на Linux CI (текст/масштаб) | Шрифты и метрики Windows отличаются от Linux, поэтому не считайте зелёный Windows-прогон доказательством. Воспроизводите на Linux: `mise run e2e-linux -- e2e/ux-scale.spec.mjs -g "увеличение текста" --reporter=line` или `node infrastructure/checks/linux-e2e.mjs e2e/ux-scale.spec.mjs -g "увеличение текста" --reporter=line`. Не пушьте спекулятивный CSS-фикс без локального Linux-воспроизведения; сообщение проверки масштаба печатает переполняющие элементы (тег, класс, обрезанный текст, `left`/`right`/`width` и превышение), что ускоряет диагностику |
| Полный `mise run e2e` на Windows падает на `journal-visual`/`settings-visual` и оставляет неотслеживаемые `*-win32.png` | Это платформенные снимки: полный Linux-прогон и обновление эталонов выполняйте через `mise run e2e-linux`. Удаляйте только неотслеживаемые снимки: сначала `git clean -nd -- 'e2e/**/*-win32.png'`, затем `git clean -f -- 'e2e/**/*-win32.png'`; не удаляйте все `*-win32.png` по маске, потому что часть эталонов `visual.spec.mjs` хранится в Git |
| `watch-ci -- pr` завершился успехом, хотя обязательная проверка `checks` ещё не появилась | Обновлено: `watch-ci` ждёт появления и завершения проверки `checks` даже при уже завершённых `title`/`docs`. Для релизного PR после слияния другого PR передавайте `--sha <head>`, чтобы не принять обновлённый head за проверенный |
| Визуальный снимок Playwright упал на одном размере или теме, хотя интерфейс не менялся | Сначала сверьте эталоны с текущим коммитом: `mise run visual-baselines -- --ref <ветка>` (см. [визуальные эталоны](../guides/development.md#визуальные-эталоны)). Если изменённых PNG нет, это плавающий рендер, а не регрессия: скачайте артефакт упавшей browser-джобы `gh run download <run-id> -n e2e-failure-<N> -D .local/e2e-failure` (`N` — номер из имени job), посмотрите `actual`, `expected`, `diff` и `error-context.md`, затем повторите только упавшие job: `gh run rerun <run-id> --failed` и `mise run watch-ci -- run <run-id>`. Не обновляйте PNG под флейк и не меняйте код интерфейса без воспроизводимой причины |
| Деплой не запустился или завершился ошибкой после релиза | Проверьте job `publish` в `release.yml`: он запускает `production.yml` через `workflow_dispatch`; после окончания выпуска запустите вручную `gh workflow run production.yml --repo deniskelin/MintyFlow --ref main -f tag=vX.Y.Z` |
| Не удалось запустить workflow через `workflow_dispatch` | Workflow должен существовать на default-ветке (`main`); для генерации Linux-эталонов используйте `visual-baselines.yml` с входом `branch` |
| Нужно дождаться CI без ручного опроса | Используйте `mise run watch-ci -- run <id>` или `mise run watch-ci -- pr <номер> [--sha <коммит>]`: `--sha` отсекает устаревший head PR после push, завершается ошибкой при смене уже совпавшего head или несовпадении дольше 90 с (перезапустите с новым SHA) и несовпадающем head run; полный журнал уходит в `.local/ci-watch.log`, в stdout — смены этапов и итог; опции `--interval`/`--timeout`/`--log` настраивают ожидание |
| `ru-migration.test.ts` упал на новом ключе в словаре | Новые строки добавляйте только в основные словари (`ru.ts`, `dashboard-ru.ts`, `accounts-ru.ts`, `operations-ru.ts`, `calendar-ru.ts`, `analytics-ru.ts`, `settings-ru.ts`); переиспользуемые словари (`navigation.ru.ts`, `card-ru.ts`, `demo-ru.ts` и другие) сохраняют только baseline-пути. Подробнее — [тексты и словари](../features/interface.md#тексты-и-словари) |
| После изменения ширины сайдбара или оболочки таблицы админки/журнала на 1440 показывают карточки или ломается выравнивание колонок | Пороги `@container admin-panel` в `apps/web/src/admin.css` и `@container journal-table` в `apps/web/src/journal/journal-table.css` зависят от полезной ширины основной колонки, а не от ширины окна. Проверьте и при необходимости обновите порог и Linux-эталоны `e2e/journal-visual.spec.mjs` |

## Полезные безопасные команды

```sh
git status --short
git worktree list
mise run worktree -- opencode/<задача>
mise run status
mise run logs
mise run doctor
mise run release-status
mise run production-status
pnpm check:fast
docker compose ls
docker compose -p <проект> -f compose.yaml -f infrastructure/compose/compose.test.yaml logs
gh pr list --state open --limit 20 --json number,title,headRefName,mergeStateStatus
gh pr view <pr> --json state,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup
gh issue list --state open --limit 50 --json number,title
gh run list --limit 10
gh run view <run-id> --log-failed
mise run watch-ci -- run <run-id>
mise run watch-ci -- pr <pr> --sha <commit>
mise run github-log -- <run-id>
gh release view <tag>
```

Для статуса запрашивайте только нужные поля `--json` (например, `number,title,state,headRefName,mergeStateStatus`), а `body`, `files` и `commits` — только когда они действительно нужны: полные ответы `gh` заметно раздувают контекст.

Для ожидания проверок и релизов используйте `mise run watch-ci -- run <id>` и `mise run watch-ci -- pr <номер>`, а не повторяющиеся `sleep` и точечные запросы или шумный `gh run watch`/`gh pr checks --watch`: команда пишет детали в `.local/ci-watch.log` и показывает прогресс и итог. Длинные локальные команды перенаправляйте в `.local/*.log` и читайте только хвост или ошибки (см. [локальные проверки и логи](#локальные-проверки-и-логи)).

Для проверки конфигурации Compose без вывода секретов используйте `docker compose config --quiet` (для HTTPS-режима предварительно задайте `MINTYFLOW_HOST=localhost`). Перед запуском `gh run view` убедитесь, что в журнале нет чувствительных данных, которые нельзя цитировать.

## Связанные документы

- [Правила разработки и проверки](../guides/development.md)
- [Развёртывание, резервные копии и обновления](../guides/deployment.md)
- [Продакшен и ручное восстановление](../production.md)
- [Архитектура](../architecture/architecture.md)
- [Скиллы и зависимости](skills.md)
