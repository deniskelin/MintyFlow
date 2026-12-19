# Диагностика для агентов

Краткий справочник по типичным сбоям и безопасным проверкам. Подробные процедуры остаются в [разработке](../development.md), [развёртывании](../deployment.md) и [продакшене](../production.md); здесь — навигация по ним и особенности Windows, Git, pnpm, Prisma, SSH, GHCR и Release Please.

## Безопасная диагностика

- Не выводите содержимое `.env`, `secrets/`, `mintyflow.key`, `backup.key`, `admin.password`, ключей TOTP и PIN, cookie, GitHub-токенов, `MINTYFLOW_DEPLOY_KEY`, `MINTYFLOW_HOST_KEY` и паролей реестров. В пересказе заменяйте значения на `<REDACTED>`.
- `docker compose config` без `--quiet` подставляет значения переменных окружения в вывод. Для проверки синтаксиса используйте `docker compose ... config --quiet`, а результат с секретами не копируйте в Issues, PR и чат.
- Не удаляйте тома (`down -v`), не пересоздавайте ключи, не двигайте теги, не публикуйте черновик релиза вручную и не запускайте миграции на продакшене. Для продакшена действия выполняются по [production.md](../production.md), обычно владельцем сервера или через GitHub Actions.
- Локальные команды не должны указывать на продакшен. Проекты Compose различаются: `mintyflow` — локальная установка, `mintyflow-dev` — разработка, `mintyflow-test` — тесты, `mintyflow-e2e` — браузерный тест, `mintyflow-restored` — проверка восстановления. Продакшен живёт в `/opt/mintyflow-production` и обновляется только workflow.
- При сбое сначала сохраните журналы и вывод команды, затем устраняйте причину. Не маскируйте ошибку отключением проверок безопасности.

## Две среды

| Среда | Где описана | Запуск и адрес | Как обновляется |
|---|---|---|---|
| Локальная | [README](../../README.md), [deployment.md](../deployment.md), [development.md](../development.md) | `mise run up` → `http://127.0.0.1:4173`; `mise run dev` → `http://127.0.0.1:4174` | Вручную локальными командами `mise run build`, `mise run up`, `mise run https` |
| Продакшен | [production.md](../production.md) | `https://fiiiiig.mooo.com`; сервер `/opt/mintyflow-production` | Только после успешного стабильного релиза workflow [«Продакшен MintyFlow»](../../.github/workflows/production.yml); окружение GitHub `production` допускает только `main` |

Локальная сборка из исходников не требует GHCR. Продакшен использует только опубликованные приватные образы по дайджестам из `images.txt`; пуш в ветку, тег, черновик или предварительная версия его не переключают. Изменения в `main` сами на продакшен не попадают.

## Windows Git и worktree

- Новую задачу ведите в отдельной worktree `.worktrees/<задача>` с веткой `<харнесс>/<задача>` от актуального `origin/main`: `git fetch origin`, затем `git worktree add .worktrees/<задача> -b opencode/<задача> origin/main`. Список копий — `git worktree list`. Не меняйте чужие worktree и основную копию. После слияния PR удалите worktree (`git worktree remove .worktrees/<задача>`) и ветку.
- Перед началом работы в уже выданной worktree проверьте базу: `git fetch origin main` и `git log --oneline HEAD..origin/main`. Если ветка отстала от `origin/main`, создайте ветку задачи от актуального `origin/main` или перенесите свои коммиты через `git rebase origin/main`; не начинайте изменения на устаревшей базе.
- `.env` не входит в Git и отсутствует в новой worktree. Если основная копия использует зеркала, перенесите в `.env` worktree только несекретные `NODE_IMAGE`, `CADDY_IMAGE`, `NPM_REGISTRY`, `PRISMA_ENGINES_MIRROR`; не копируйте секреты, `COMPOSE_PROFILES` и пароли.
- В репозитории действует `.gitattributes`: `* text=auto eol=lf` и `*.cmd text eol=crlf`. Скрипты `*.sh`, `Dockerfile`, YAML и документация должны оставаться с LF. Не включайте глобальный `core.autocrlf=true` ради обхода проблемы. Если Git показывает изменёнными файлы из-за переводов строк, проверьте `git diff --check` и при необходимости переиндексируйте конкретные файлы через `git add --renormalize <файл>`; не переформатируйте весь репозиторий.
- В Git Bash и PowerShell указывайте пути в кавычках, если в них есть пробелы. В Bash-скриптах используйте прямые слеши. Примеры с `export` из документации выполняйте в Bash; в PowerShell переменные задаются через `$env:ИМЯ = "значение"`.
- При ошибке `Filename too long` включите длинные пути (`git config --system core.longpaths true` или `git config core.longpaths true` в репозитории) и по возможности размещайте worktree по более короткому пути.
- Если `git worktree remove` не может удалить каталог из-за занятых файлов, закройте редактор, Node.js, Docker-процессы и повторите. В новой worktree при необходимости подтвердите доверие к `mise.toml`: `mise trust mise.toml`.

## Перед открытием Pull Request

- Сделайте `git fetch origin`, проверьте `git log --oneline HEAD..origin/main` и при отставании выполните `git rebase origin/main` до открытия PR. После rebase заново запустите `pnpm lint` и `pnpm typecheck`: новые коммиты в `main` могли добавить код, не проходивший ваши строгие флаги.
- Убедитесь, что PR не конфликтует с `main`: `gh pr view <номер> --json mergeable,mergeStateStatus` должен показывать `MERGEABLE`/`MERGEABLE`, а не `CONFLICTING`/`DIRTY`. Конфликт блокирует часть проверок и откладывает слияние.
- Изменения `Dockerfile`, `.dockerignore`, workspace-зависимостей или lockfile считаются проверенными только после реального `mise run lint`/`mise run test` или зелёного CI. Временные образы и локальные обходы не заменяют сборку Dockerfile: сетевые сбои Docker не отменяют проверку образа.
- Для установки production-зависимостей API с workspace-пакетами используйте фильтр с зависимостями (`pnpm --filter "@mintyflow/api..." install ...`): обычный `--filter @mintyflow/api` не ставит зависимости `@mintyflow/contracts` (например, `zod`).

## Node.js, npm и pnpm

- В корне зафиксирован `packageManager: pnpm@11.25.0`. CI ставит его через `npm install --global pnpm@11.25.0` и запускает `pnpm install --frozen-lockfile --ignore-scripts`. Не смешивайте npm и pnpm в рабочем пространстве и не коммитьте `package-lock.json`.
- Для локального браузерного теста нужны Node.js 24 и pnpm из `package.json`: `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm exec playwright install chromium`, `pnpm e2e`. Вместо загрузки Chromium можно задать `PLAYWRIGHT_CHANNEL=chrome`.
- Если `pnpm` не найден, установите его командой выше или включите Corepack и перезапустите терминал. Проверьте версии: `node --version` (ожидается 24 для e2e и проверок) и `pnpm --version` (11.25.0).
- Если Node.js уже установлен через mise, но команда `node` не найдена в PATH, запускайте её через `mise exec node@24 -- node --version`; для локального Playwright используйте `mise exec node@24 -- node node_modules/@playwright/test/cli.js test ...` после установки зависимостей. Для штатных проверок предпочитайте контейнерные `mise run lint` и `mise run test`.
- Ошибка `ERR_PNPM_OUTDATED_LOCKFILE` означает, что `pnpm-lock.yaml` не соответствует `package.json`. Если зависимости не менялись намеренно, не обновляйте lockfile вслепую. Если менялись — обновите его штатно и закоммитьте вместе с изменениями.
- При проблемах с загрузкой пакетов и образов в Docker задайте зеркала в `.env`: `NPM_REGISTRY`, `NODE_IMAGE`, `CADDY_IMAGE`, `PRISMA_ENGINES_MIRROR` (см. [локальную сборку](../deployment.md#локальная-сборка)). Учётные данные в параметры сборки не передавайте.
- Если обновление или загрузка не проходит из-за сети, повторите попытку через HTTP-прокси `18.11.11.2:7890`: задайте `HTTP_PROXY=http://18.11.11.2:7890` и `HTTPS_PROXY=http://18.11.11.2:7890` (при необходимости `ALL_PROXY=http://18.11.11.2:7890`). Для Docker настройте прокси в Docker Desktop/daemon или передайте его параметрами сборки. Прокси не отменяет проверки безопасности и не используется для обхода доступа к данным.

## Prisma

- Схема: `apps/api/prisma/schema.prisma`, миграции: `apps/api/prisma/migrations/`, конфигурация: `apps/api/prisma.config.ts`. Клиент генерируется в `apps/api/src/generated/prisma` и игнорируется Git.
- После изменения схемы локально пересоберите ядро и сгенерируйте клиент: `pnpm --filter @mintyflow/core build`, затем `pnpm --filter @mintyflow/api exec prisma generate`. Это нужно для локальной проверки типов API. В Docker генерация выполняется при сборке образа migrate.
- `mise run test` применяет миграции на чистой PostgreSQL и проверяет отсутствие расхождений схемы с миграциями (`migrate diff`). Новые миграции добавляйте только против одноразовой локальной или тестовой базы; на продакшене миграции применяет контейнер migrate в рамках workflow.
- На Windows ошибка `EPERM` при перезаписи `query_engine-windows.dll.node` обычно означает, что файл занят запущенным Node.js, API, тестами или редактором. Остановите эти процессы и повторите генерацию.
- `P1001` (нет подключения к базе) внутри контейнеров означает неверный хост или незапущенную базу; используйте имя сервиса `db` из Compose, а не `localhost`. Ошибки загрузки движков Prisma решаются зеркалом `PRISMA_ENGINES_MIRROR`.
- Не запускайте `prisma migrate deploy` вручную на продакшене и не подключайте локальный `prisma migrate dev` к продакшен-базе.

## SSH и продакшен-деплой

- Workflow продакшена подключается к `mintyflow-deploy@fiiiiig.mooo.com` по порту `7422` с ключом из секрета `MINTYFLOW_DEPLOY_KEY` и закреплённым ключом хоста из `MINTYFLOW_HOST_KEY`. Проверка хоста включена (`StrictHostKeyChecking=yes`). Ключ на сервере ограничен принудительной командой `deploy`: интерактивная оболочка и доступ к Docker через этот ключ невозможны по замыслу.
- Первая безопасная проверка — запуск workflow [«Продакшен MintyFlow»](../../.github/workflows/production.yml) из `main` с параметром `preflight`. Он проверяет SSH, PostgreSQL и соответствие серверных файлов ветке `main` без установки.
- `Permission denied (publickey)`: секрет отсутствует, не совпадает с ключом на сервере или повреждён переносом строк. Проверьте наличие секретов в настройках репозитория и окружения `production`, не выводя значения.
- `Host key verification failed` или `REMOTE HOST IDENTIFICATION HAS CHANGED`: остановитесь и сверьте закреплённый ключ хоста с сервером. Не отключайте `StrictHostKeyChecking` и не подменяйте ключ наугад.
- Таймаут или отказ соединения на порту `7422`: проверьте доступность сервера и firewall; изменение порта или ключей — инфраструктурное изменение, а не обход диагностики.
- Ошибка соответствия серверных файлов: синхронизируйте комплект по [production.md](../production.md#синхронизация-конфигурации), не снимая блокировку `deploy.lock` и не обходя проверку контрольной суммы.
- Сбой обновления или миграции: следуйте [ручному восстановлению](../production.md#ручное-восстановление). Не запускайте старый API на изменённой схеме и не перемещайте теги.

## GHCR и приватные образы

- Релиз публикует три приватных образа: `ghcr.io/deniskelin/mintyflow-web:<версия>`, `ghcr.io/deniskelin/mintyflow-migrate:<версия>`, `ghcr.io/deniskelin/mintyflow-api:<версия>`. К GitHub Release прикрепляется `images.txt` с тремя строками дайджестов `ghcr.io/deniskelin/mintyflow-<service>@sha256:...`.
- Продакшен и `mise run update` забирают образы по дайджестам. Для ручной загрузки опубликованных образов (`compose.images.yaml`) нужен `docker login ghcr.io` с токеном, у которого есть только чтение пакетов (`read:packages`). Не используйте на сервере токен с правом записи и не печатайте токен в командах и логах.
- `unauthorized`, `denied` или `manifest unknown`: проверьте, что вход в `ghcr.io` выполнен под нужным пользователем, у токена есть `read:packages`, пакеты остаются приватными, а версия есть в стабильном Release. Для `mise run update` также нужен авторизованный GitHub CLI с доступом к приватному репозиторию.
- Ошибка публикации о видимости пакета означает, что пакет перестал быть приватным или проверка прав не прошла. Публикация намеренно прерывается; владелец должен вернуть приватную видимость до повтора.
- Если в Release нет `images.txt` или в нём не три строки, релиз не завершён. Не составляйте файл вручную и не меняйте дайджесты: устраните причину и повторите workflow выпуска по черновику.
- Без GHCR локальная установка собирается из исходников: `mise run build`, затем `mise run up`.

## Release Please и выпуск

- После изменений в `main` [Release Please](../../release-please-config.json) обновляет релизный PR по Conventional Commits. Файлы `.release-please-manifest.json` и `version.txt` должны совпадать с тегом `vX.Y.Z`. Заголовок PR проверяется workflow [«Проверки MintyFlow»](../../.github/workflows/checks.yml).
- У релизного PR от release-please workflow проверок может остаться в `action_required` или завершиться без job: PR создан `GITHUB_TOKEN`. Это не ошибка кода; ориентируйтесь на зелёные проверки исходного PR и push в `main`, а workflow выпуска заново запускает `verify` на коммите тега.
- В настройках репозитория разрешён только squash-мерж (`squash_merge_commit_title=PR_TITLE`, `squash_merge_commit_message=BLANK`): один PR даёт один Convention-коммит в `main`, и release-please не дублирует запись в `CHANGELOG.md` из-за заголовка PR в теле merge-коммита. Слияние выполняйте через `gh pr merge --squash --delete-branch`; после релиза проверяйте, что новые записи журнала не продублированы.
- Слияние релизного PR запускает [«Выпуск MintyFlow»](../../.github/workflows/release.yml): создаётся тег и черновик, проверяется точный коммит из `main` и совпадение версии, выполняются проверки, затем публикуются три образа, загружается `images.txt`, и только после этого черновик становится стабильным GitHub Release. После успешного выпуска запускается продакшен.
- Если релизный PR не появляется, проверьте журнал workflow выпуска и разрешение Actions создавать Pull Request, а также соответствие коммитов Conventional Commits.
- Если публикация прервалась после создания черновика и тега, устраните причину и запустите «Выпуск MintyFlow» вручную (`workflow_dispatch`) из `main`, указав тег черновика. Повторный запуск проверяет тот же коммит. Не перемещайте тег и не публикуйте черновик вручную.
- Ручной запуск продакшена из `main` с последним опубликованным тегом допустим для повтора установки; теги и дайджесты установленного релиза менять нельзя.
- Черновик, предварительная версия и одинокий тег не обновляют продакшен.

## Частые сбои

| Симптом | Что проверить |
|---|---|
| В diff появилось много файлов из-за CRLF | `.gitattributes`, `git diff --check`, `git add --renormalize` для нужных файлов; не менять глобальный `core.autocrlf` |
| `mise run test` упал | Журналы: `docker compose -p mintyflow-test -f compose.yaml -f compose.test.yaml logs`; следующий запуск начнётся с чистой базы |
| Порт `4173` занят | Укажите другой `MINTYFLOW_PORT` в `.env` для локальной установки или остановите конфликтующий контейнер; порт `4174` у `mise run dev` фиксирован |
| Ошибка типов API после изменения схемы | Выполните `pnpm --filter @mintyflow/core build` и `pnpm --filter @mintyflow/api exec prisma generate` |
| Ошибка скачивания зависимостей или движков Prisma в Docker | Задайте `NPM_REGISTRY`, `NODE_IMAGE`, `CADDY_IMAGE`, `PRISMA_ENGINES_MIRROR` в `.env`; если сеть всё равно недоступна, повторите через прокси `18.11.11.2:7890` (`HTTP_PROXY`/`HTTPS_PROXY` или настройки Docker) |
| Passkey не предлагается | Нужен HTTPS с доменным именем и корректный `WEBAUTHN_RP_ID`; см. [deployment.md](../deployment.md#ключи-доступа-и-второй-фактор) |
| Не удаётся резервная копия или восстановление | Проверьте `mise run test-backup`, не удаляйте ключи и тома; см. [резервные копии](../deployment.md#резервные-копии) |
| Preflight продакшена не проходит | Смотрите `gh run view <id> --log-failed`, сверяйте `docs/production.md`; не выводите секреты |
| `git worktree remove` не удаляет каталог | Закройте процессы, держащие файлы, и повторите; при необходимости удалите каталог после `git worktree prune` |
| Порт `14173` или проект `mintyflow-e2e` занят другим агентом | Задайте отдельные `MINTYFLOW_E2E_PROJECT` и `MINTYFLOW_E2E_PORT` для `pnpm e2e`; адрес и `APP_ORIGIN` подставятся автоматически |
| Production workflow пропустил деплой после релиза | Проверьте, что во время выпуска в `main` не сливались посторонние PR; после окончания выпуска запустите `gh workflow run production.yml --repo deniskelin/MintyFlow --ref main -f tag=vX.Y.Z` |
| Не удалось запустить workflow через `workflow_dispatch` | Workflow должен существовать на default-ветке (`main`); для генерации Linux-эталонов используйте `visual-baselines.yml` с входом `branch` |
| Нужно дождаться CI без ручного опроса | Используйте `gh run watch <id> --exit-status` или `gh pr checks <pr> --watch` вместо повторяющихся запросов |

## Полезные безопасные команды

```sh
git status --short
git worktree list
mise run status
mise run logs
docker compose ls
docker compose -p mintyflow-test -f compose.yaml -f compose.test.yaml logs
gh run list --limit 10
gh run view <run-id> --log-failed
gh run watch <run-id> --exit-status
gh pr checks <pr> --watch
gh release view <tag>
```

Для ожидания проверок и релизов используйте `gh run watch` и `gh pr checks --watch`, а не повторяющиеся `sleep` и точечные запросы — это экономит контекст и не создаёт лишних обращений к API.

Для проверки конфигурации Compose без вывода секретов используйте `docker compose config --quiet` (для HTTPS-режима предварительно задайте `MINTYFLOW_HOST=localhost`). Перед запуском `gh run view` убедитесь, что в журнале нет чувствительных данных, которые нельзя цитировать.

## Связанные документы

- [Правила разработки и проверки](../development.md)
- [Развёртывание, резервные копии и обновления](../deployment.md)
- [Продакшен и ручное восстановление](../production.md)
- [Архитектура](../architecture.md)
- [Скиллы и зависимости](skills.md)
