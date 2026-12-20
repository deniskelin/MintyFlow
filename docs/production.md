# Продакшен MintyFlow

Изменения из `main` проверяются [локально](deployment.md#локальная-сборка). Для [продакшена](https://fiiiiig.mooo.com) нужен опубликованный стабильный релиз с тегом `vX.Y.Z`, начиная с `v1.0.0`. Пуш в ветку, черновик, предварительная версия и один лишь тег не переключают продакшен.

## Политика выпуска

1. Убедитесь, что проверки Pull Request прошли. Workflow выпуска заново выполняет `verify` на коммите тега перед публикацией; отдельного push-запуска проверок в `main` нет. У релизного PR от release-please проверка `checks` не запускается, потому что он меняет только журнал, версию и manifest: это нормально, ориентируйтесь на проверки исходного PR и `verify` workflow выпуска.
2. [Выпуск MintyFlow](../.github/workflows/release.yml) проверяет коммит, публикует три приватных образа в GHCR и прикрепляет к релизу `images.txt`. Повторный запуск для черновика безопасен: подтверждённые дайджесты переиспользуются, а неполный релиз не публикуется.
3. После успешного выпуска [workflow выпуска](../.github/workflows/release.yml) запускает [«Продакшен MintyFlow»](../.github/workflows/production.yml) через `workflow_dispatch` с тегом релиза. Продакшен workflow сопоставляет SHA с последним стабильным релизом и проверяет принадлежность к `main`. GitHub Environment `production` допускает только ветку `main`. SSH использует закреплённый ключ хоста. Временный токен GitHub имеет только чтение содержимого и пакетов.
4. GitHub Actions сравнивает контрольную сумму серверных файлов с версией из проверенного коммита, сервер повторяет проверку под блокировкой. Сервер загружает образы по дайджестам. Пока API работает, он передаёт свежий дамп в отдельный PostgreSQL в закрытой сети Docker и запускает миграции выпуска с временной ролью. Временный контейнер, том и сеть удаляются по завершении. При ошибке обновление прекращается.
5. После успешной пробы сервер останавливает API, создаёт и проверяет зашифрованную копию. Во время миграций доступ к API прерывается. Новый API запускается после миграций и закрытия первичной регистрации. Caddy получает сертификат автоматически. После проверки HTTPS сервер сохраняет `compose.yaml`, `images.env` и `manifest.sha256` в `releases/<тег>/`, затем обновляет `current.env`. Пароли и ключи остаются в `secrets/`.
6. Проверьте [состояние базы](https://fiiiiig.mooo.com/api/health) и вход. В Actions можно запустить «Продакшен MintyFlow» из `main` с параметром `preflight` для проверки SSH, PostgreSQL и соответствия конфигурации ветке `main` без установки или с последним опубликованным тегом для повтора. Теги нельзя перемещать. Сервер отклоняет понижение версии и изменение дайджестов установленного тега.
7. После развёртывания workflow запускает `node infrastructure/checks/smoke.mjs --profile production`: проверяет TLS и срок сертификата, перенаправление HTTP, API, PostgreSQL, версию `version.txt` и `/api/health`, статику интерфейса и PWA. Если в окружении `production` заданы секреты `MINTYFLOW_SMOKE_EMAIL` и `MINTYFLOW_SMOKE_PASSWORD`, дополнительно входит в изолированную учётную запись без второго фактора, проверяет финансовый прогноз во временном портфеле и удаляет его. Секреты не выводятся в журнал. Для ручной проверки выполните `mise run test-production` с теми же переменными; без них проверяются публичные компоненты, а `-- --require-auth` требует вход.

Если автоматический запуск продакшена не произошёл или деплой завершился ошибкой, после окончания выпуска запустите проверку вручную из `main` с последним тегом: `gh workflow run production.yml --repo deniskelin/MintyFlow --ref main -f tag=vX.Y.Z`. Для проверки SSH без деплоя используйте `-f tag=preflight`. Не перемещайте теги и не публикуйте черновик вручную; повторный запуск продакшена безопасен.

## Сервер

Рабочий каталог — `/opt/mintyflow-production`. Серверные файлы из [infrastructure/production](../infrastructure/production) устанавливаются администратором перед первым запуском. Изменения Compose и скриптов требуют отдельной синхронизации с сервером. Ключ GitHub может запустить только установленный `deploy.sh`. У него нет интерактивного доступа или членства в группе Docker.

- Входящие TCP-порты приложения — 80 и 443. X-UI не участвует в маршрутизации.
- База и роль `mintyflow_prod` используют существующий PostgreSQL через сеть `mintyflow-postgres_default`.
- Каталог доступен только root. В `secrets` находятся пароль роли и два независимых ключа PIN и TOTP. При первом запуске создаётся `admin@fiiiiig.mooo.com` с паролем из `admin.password`. Смените его после входа. Для последующих запусков файл должен оставаться доступен для монтирования.
- В 02:32 по времени сервера cron запускает `backup.sh`. Ежедневные архивы хранятся 30 дней. Копии перед обновлением сохраняются отдельно. Контролируйте место командой `df -h /opt`. Сделайте личную копию `backup.key` вне сервера. Локальные архивы не защищают от потери сервера.

## Синхронизация конфигурации

1. В проверенном коммите выполните `bash infrastructure/production/bundle.sh --list` для получения [перечня файлов](../infrastructure/production/bundle.sh) и `bash infrastructure/production/bundle.sh` для получения SHA-256. Передайте файлы во временный закрытый каталог на сервере. Сверьте там результат `bash bundle.sh` с локальным.
2. Из `/opt/mintyflow-production` захватите блокировку в отдельной оболочке Bash командой `exec 9>deploy.lock && flock -n 9`. При отказе дождитесь завершения текущего деплоя. Сохраните прежний комплект файлов отдельно.
3. **При переходе с 1.0.0** до замены рабочего Compose сверьте его с файлом установленного тега и дайджесты в `current.env` с `images.txt`. Выполните из рабочего каталога `bash /путь/к/проверенному/комплекту/release.sh seed`. Проверьте `(cd releases/v1.0.0 && sha256sum -c manifest.sha256)`. При расхождении прервите обновление. Для первой установки без `current.env` этот шаг не нужен.
4. Установите файлы из перечня от root, для shell-скриптов задайте режим 700. Сохраните `secrets/`, `releases/`, `admin.password`, архивы, ключи и файлы версий на месте. Повторите проверку суммы в рабочем каталоге. При ошибке верните прежний комплект.
5. **Освободите блокировку** командой `flock -u 9 && exec 9>&-` или закройте оболочку. Только затем запустите `preflight` из GitHub Actions. Сервер захватывает ту же блокировку. Для повторной установки по тегу требуется версия с поддержкой проверки комплекта, начиная с 1.0.1.

## Очистка образов MintyFlow

На сервере systemd запускает `image-retention.sh --apply` после замены `current.env` и каждый час. Служба ждёт освобождения `deploy.lock` до двух минут. При занятой блокировке повтор произойдёт по таймеру. Установка отдельная, состав проверяемого комплекта деплоя не меняется.

Скрипт сверяет `current.env` и `previous.env` с сохранёнными манифестами и проверяет локальное наличие образов API, web и migrate. Если любой комплект неполон, очистка прекращается. На новой установке дождитесь двух успешных релизов. Ссылки по дайджестам других версий этих трёх репозиториев удаляются без принуждения. Сохраняются образы контейнеров, включая остановленные. Тома, резервные копии и каталог releases не затрагиваются. Для отката проверьте совместимость схемы по разделу «Сбой обновления».

Для установки передайте проверенные файлы из `infrastructure/production` в отдельный каталог на сервере и выполните от root из этого каталога

```bash
install -m 0700 image-retention.sh /opt/mintyflow-production/
/opt/mintyflow-production/image-retention.sh --dry-run
systemd-analyze verify mintyflow-image-retention.*
install -m 0644 mintyflow-image-retention.* /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now mintyflow-image-retention.path mintyflow-image-retention.timer
```

Первый запуск таймера возможен сразу. Сначала проверьте список удаления в режиме просмотра. Результат доступен через `journalctl -u mintyflow-image-retention.service`. Для приостановки выполните `systemctl disable --now mintyflow-image-retention.path mintyflow-image-retention.timer`. Для проверки правил без обращения к Docker выполните в репозитории `bash infrastructure/production/image-retention.test.sh`.

## Мониторинг

[Workflow «Мониторинг MintyFlow»](../.github/workflows/monitor.yml) запускается только вручную (`gh workflow run monitor.yml --repo deniskelin/MintyFlow --ref main`) и проверяет доступность сайта, срок TLS-сертификата, API, PostgreSQL и результат последнего выпуска и деплоя. При сбое шаг завершается с ошибкой, поэтому GitHub присылает уведомление владельцу; если задан секрет `MINTYFLOW_ALERT_WEBHOOK`, отправляется JSON-уведомление без секретов. Локально ту же проверку можно выполнить командой `mise run monitor` или `mise run production-status`. Расписание в GitHub Actions отключено, чтобы не запускать лишние job-ы; постоянный мониторинг обеспечивает серверный cron ниже.

Для проверки диска, памяти, контейнера PostgreSQL, целостности `current.env` и свежести ежедневных копий на сервере установите `infrastructure/production/monitor.sh` в `/opt/mintyflow-production/monitor.sh` (файл не входит в `bundle.sh` и не меняет сумму серверного комплекта) и настройте cron по регламенту ниже.

В `/etc/mintyflow-monitor.env` с правами `600` можно задать `MINTYFLOW_ALERT_WEBHOOK`, пороги `MINTYFLOW_MIN_DISK_GB`, `MINTYFLOW_MIN_MEM_MB`, `MINTYFLOW_CERT_MIN_DAYS`, `MINTYFLOW_BACKUP_MAX_AGE_HOURS` и `MINTYFLOW_PUBLIC_URL`. Состояние хранится в `monitor.state`: при первом сбое или изменении набора сбойных проверок уходит оповещение `failure`, при восстановлении — `recovery`, повтор того же сбоя не дублирует сообщение. В уведомление попадают только имена проверок и обезличенные сообщения без паролей, токенов, адресов и финансовых данных. Сценарий сбоя, восстановления и отсутствия секретов в оповещении проверяется командой `bash infrastructure/production/monitor.test.sh`.

#### Регламент установки серверного монитора

1. На рабочей машине из проверенного коммита передайте только `infrastructure/production/monitor.sh` во временный закрытый каталог на сервере (например, `scp infrastructure/production/monitor.sh root@fiiiiig.mooo.com:/root/monitor.sh.new`). Сверьте `sha256sum` файла с локальным.
2. На сервере от root выполните `install -o root -g root -m 0700 /root/monitor.sh.new /opt/mintyflow-production/monitor.sh` и удалите временную копию. Скрипт не входит в `bundle.sh` и не меняет проверяемую сумму комплекта деплоя.
3. Создайте `/etc/mintyflow-monitor.env` с правами `0600` и укажите `MINTYFLOW_ALERT_WEBHOOK` (если используется) и пороги. Проверьте запуск без записи боевого состояния: `MINTYFLOW_MONITOR_STATE=/tmp/mintyflow-monitor.state bash /opt/mintyflow-production/monitor.sh`; затем удалите временный state-файл.
4. Установите `/etc/cron.d/mintyflow-monitor` с запуском от root каждые 15 минут и проверьте журнал после первого запуска:
   ```cron
   */15 * * * * root . /etc/mintyflow-monitor.env && /opt/mintyflow-production/monitor.sh >>/var/log/mintyflow-monitor.log 2>&1
   ```
5. При обновлении `monitor.sh` повторите шаги 1–3 и убедитесь, что `monitor.state` остаётся на месте, чтобы не потерять состояние для оповещения о восстановлении.

#### Изолированная учётная запись для проверки продакшена

Полная проверка `smoke.mjs` на продакшене использует отдельную учётную запись без прав администратора и без второго фактора. Она не должна содержать реальных финансовых данных; временный портфель создаётся и удаляется за один запуск.

1. Сгенерируйте или введите пароль от 15 до 128 символов и создайте/обновите учётную запись из проверенного релиза на сервере от root под блокировкой `deploy.lock` (как в разделе синхронизации), передав пароль только через stdin:
   ```bash
   read -rsp 'Пароль smoke-аккаунта: ' MINTYFLOW_SMOKE_PASSWORD; echo
   release=$(sed -n 's/^VERSION=//p' /opt/mintyflow-production/current.env)
   printf '%s' "$MINTYFLOW_SMOKE_PASSWORD" | docker compose -p mintyflow-production --project-directory /opt/mintyflow-production \
     -f "/opt/mintyflow-production/releases/$release/compose.yaml" \
     --env-file /opt/mintyflow-production/current.env \
     run --rm --no-deps -T api node apps/api/dist/smoke-account.js smoke@fiiiiig.mooo.com
   unset MINTYFLOW_SMOKE_PASSWORD
   ```
   Скрипт читает пароль из stdin, создаёт пользователя без прав администратора либо сбрасывает пароль существующей изолированной учётной записи, удаляя её сессии, Passkeys, резервные коды и второй фактор. Учётную запись администратора или пользователя с портфелями скрипт не изменяет.
2. На рабочей машине сохраните тот же пароль в секреты окружения `production` (не передавайте его через аргументы командной строки):
   ```bash
   gh secret set MINTYFLOW_SMOKE_EMAIL --env production --repo deniskelin/MintyFlow --body smoke@fiiiiig.mooo.com
   gh secret set MINTYFLOW_SMOKE_PASSWORD --env production --repo deniskelin/MintyFlow
   ```
   Для второй команды введите пароль в запросе или передайте его через stdin. После этого workflow «Продакшен MintyFlow» будет выполнять авторизованный финансовый сценарий после каждого деплоя; секреты в журнал не выводятся. Временный портфель удаляется в конце проверки, а при ошибке очистки скрипт сообщает об этом.

## Telegram-бот

Telegram-уведомления и вход через Telegram включаются файлом `secrets/telegram/token` с токеном от @BotFather. Каталог `secrets/telegram` монтируется только в API и демон `telegram` как `/host-secrets`; контейнеры работают под пользователем `node`, поэтому каталогу нужны права `711`, а файлу — `444` (закрытость обеспечивает родительский каталог установки, доступный только root). Токен никогда не попадает в логи, базу и резервные копии. Демон использует образ API (`API_IMAGE`) и запускается профилем `telegram`: при наличии файла скрипт активации поднимает и перезапускает его вместе с API, при откате возвращает предыдущий контейнер. Внутренний обмен API↔бот закрыт Caddy снаружи и подписан токеном, производным от ключа PIN, поэтому сохраняйте `secrets/pin` и при восстановлении на новом сервере создайте `secrets/telegram/token` заново.

Без файла токена сервис не запускается, а API работает как обычно. Подробная инструкция и пользовательские сценарии — в [документации Telegram-бота](telegram.md).

## Сбой обновления

Если резервирование не удалось, сервер запускает API с прежним Compose только когда он работал перед остановкой и прежний образ подтверждает состояние миграций. При сбое активации сервер останавливает API и веб-клиент. Автоматический возврат требует совпадения схемы Prisma и всех SQL-миграций обоих образов, а также успешного `prisma migrate status` прежней версии. Сервер использует сохранённый комплект из `releases/<тег>/`, проверяя суммы и совпадение `images.env` с `current.env`. Даже при успешном возврате деплой помечается ошибкой, `current.env` остаётся прежним.

### Ручное восстановление

При несовместимой миграции оставьте приложение остановленным. Работайте из `/opt/mintyflow-production` под блокировкой из шага 2. Проверьте журналы и зафиксируйте текущее состояние базы отдельной копией. Согласуйте с владельцем момент восстановления и сверку операций, появившихся после копирования.

1. Выберите последний успешный выпуск, совместимый с архивом. Если активация завершилась ошибкой, его тег указан в `current.env`. Для возврата после успешного обновления проверьте `previous.env`. При чистой первой установке без снимка потребуется отдельно подготовить комплект из проверенного тега. В примере ниже замените тег, имя архива и уникальный суффикс баз. Выполните в Bash.

```bash
set -euo pipefail
umask 077
db=mintyflow-postgres-db-1
release=releases/v1.0.0
archive=backups/ИМЯ.age
restore=mintyflow_restore_20261215
saved=mintyflow_saved_20261215
(cd "$release" && sha256sum -c manifest.sha256)
app=(docker compose -p mintyflow-production --project-directory . -f "$release/compose.yaml" --env-file "$release/images.env")
"${app[@]}" stop api web
docker exec "$db" createdb -U postgres -O mintyflow_prod "$restore"
docker exec "$db" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "REVOKE ALL ON DATABASE $restore FROM PUBLIC"
age -d -i backup.key "$archive" |
  docker exec -i "$db" pg_restore --exit-on-error --no-owner --no-acl -U postgres --role=mintyflow_prod -d "$restore"
age -d -i backup.key "$archive.keys" | tar -df -
```

2. Если ключи отличаются, извлеките архив ключей в отдельный закрытый каталог. До продолжения восстановите соответствующие TOTP и PIN, сохранив предыдущие ключи. Пароль роли БД должен соответствовать действующему PostgreSQL. Убедитесь, что к восстановленной базе нет постороннего доступа. Проверьте миграции и данные именно в копии.

```bash
"${app[@]}" run --rm --no-deps -T -e PGDATABASE="$restore" migrate node node_modules/prisma/build/index.js migrate status
docker exec "$db" psql -U postgres -d "$restore" -c 'SELECT count(*) FROM "Operation"'
```

3. Сверьте количество операций и контрольные остатки с владельцем. Убедитесь, что приложения остановлены и к обеим базам нет подключений. Переключите имена баз из служебной БД. Сохраните исходную БД до завершения сверки.

```bash
docker exec "$db" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -1 \
  -c "ALTER DATABASE mintyflow_prod RENAME TO $saved" \
  -c "ALTER DATABASE $restore RENAME TO mintyflow_prod"
"${app[@]}" up -d --pull never --wait --wait-timeout 120 api web
curl -fsS https://fiiiiig.mooo.com/api/health | grep -q '"database":"ok"'
```

4. Проверьте вход, портфели и остатки. После успешной проверки сохраните прежний `current.env` отдельно и атомарно обновите его через `cp "$release/images.env" current.env.tmp && mv current.env.tmp current.env`. Освободите блокировку.
5. Если проверка не прошла, остановите API и веб-клиент, сохраните журналы и обе базы. Для отмены переключения при отсутствии подключений выполните обратное переименование в одной транзакции — сначала `mintyflow_prod` в имя из `$restore`, затем базу из `$saved` в `mintyflow_prod`. Верните соответствующие ключи. До подтверждения совместимости не запускайте приложение. При завершении оболочки из-за ошибки заново захватите блокировку и проверьте фактические имена баз перед любыми действиями.
