# CI, проверки и релиз

Карта GitHub Actions и локальных обёрток. Детали команд — в [разработке](../guides/development.md), [политике выпуска](../production.md#политика-выпуска) и [диагностике](diagnostics.md).

## Где выполняются workflow

- `docs.yml`, `ux-measurements.yml`, `title.yml`, `production.yml`, `visual-baselines.yml`, `ci-metrics.yml` и `monitor.yml` всегда идут на GitHub-hosted `ubuntu-latest`.
- `checks.yml` и `release.yml` могут использовать self-hosted runner, если в переменной репозитория `MINTYFLOW_RUNNER` задан его label; без неё — `ubuntu-latest`. В `checks.yml` задания для `pull_request` из fork принудительно идут на `ubuntu-latest`, а `MINTYFLOW_RUNNER` применяется только к доверенным событиям.
- В CI `backend` и `operations` используют уникальные Compose-проекты `mintyflow-test-<run_id>-<attempt>-<job>` и соответствующие образы `<project>-<service>`; локально те же имена выводит `infrastructure/production/test-env.sh`. Поэтому несколько runner на одном Docker-демоне не конфликтуют.
- Отдельного CI-сервера нет. Прод-сервер деплоится по SSH из `production.yml` и сам CI не запускает.

## Workflow по этапам

| Этап | Workflow | Триггер | Что делает |
| --- | --- | --- | --- |
| Заголовок PR | `title.yml` | `pull_request` opened/edited/reopened/synchronize | Проверяет Conventional Commits; контекст `title` обязателен в branch protection |
| Документация | `docs.yml` | PR с изменениями Markdown/конфигов документации, вручную | `docs.mjs` |
| UX-замеры | `ux-measurements.yml` | PR с изменениями `docs/ux-audit/*.mjs` | Тесты измерений и матрицы |
| Проверки PR | `checks.yml` | `pull_request`, `workflow_call`, вручную | `scope` выбирает режим `full`, `docs` или `release`; обязательный агрегат `checks` |
| Метрики CI | `ci-metrics.yml` | `workflow_run` после `Проверки MintyFlow` по PR, вручную | Пишет отчёт в Actions Summary, не блокирует merge |
| Релиз | `release.yml` | `push` в `main`, вручную по тегу | Release Please, `verify`, публикация образов в GHCR, запуск продакшена |
| Продакшен | `production.yml` | `workflow_dispatch` из `main` | Проверяет тег и SHA, деплоит по SSH, выполняет smoke, confirm/rollback и recovery |
| Мониторинг | `monitor.yml` | только вручную | Проверяет прод и отправляет webhook; постоянный мониторинг — systemd/cron на сервере |
| Эталоны | `visual-baselines.yml` | только вручную | Снимает Linux-скриншоты и отдаёт артефактом |

## Режимы `checks.yml`

- `full`: `quality`, `backend`, `operations`, `scripts`, `weights`, `browser` (5 шардов) и агрегат `checks`.
- `docs`: только `docs_check` для PR, меняющего исключительно `*.md`.
- `release`: только `release_check` для релизного PR Release Please (`release-please--branches--main`, заголовок `chore(main): release X.Y.Z`, изменения только в `version.txt`, `CHANGELOG.md` и `.github/.release-please-manifest.json`); проверяет метаданные релиза, документацию, собирает образ `web` с версией из `version.txt` релизного PR через `build-cache` и проверяет бюджет веб-сборки до слияния.
- Вызов `checks.yml` из `release.yml` всегда идёт в режиме `full` на точном SHA тега, даже для коммита Release Please: объединённый `main` мог не проходить полный набор после слияния PR.

`scripts` запускает все `docs/ux-audit/*.test.mjs` (включая матрицу CSV). `weights` перебирает до 10 последних успешных PR-запусков `checks.yml` и берёт журнал первого полного запуска с успешным `browser (1)`; если подходящего нет, используется `infrastructure/checks/browser-times.json`. Пять групп Playwright получают один набор замеров. Кэш Docker-слоёв разделён по job'ам: `backend` экспортирует слои api/web/migrate/test/checks, `browser` — отдельный кэш с Playwright, `release_check` восстанавливает общий кэш и пересобирает слой `web` под версию релизного PR.

## Релиз и прод

1. PR сливается squash-мержем в `main`; push запускает `release.yml`.
2. Release Please обновляет релизный PR; его `checks` идёт в режиме `release`.
3. После слияния релизного PR `release.yml` проверяет тег и запускает полный `verify` (`checks.yml`) на точном SHA тега, публикует три образа и `images.txt`.
4. `release.yml` запускает `production.yml`. Workflow генерирует `nonce`, сервер пишет `rollback.pending` до `activate.sh`, затем выполняются smoke и `confirm`/`rollback`; при ошибке установки отдельный шаг `recover` идемпотентно откатывает версию по `rollback.pending`, после чего проверяется восстановленная версия.

## Метрики и артефакты

- `ci-metrics.yml` пишет в Summary запуска: длительность, медиану и P95 отдельно для режимов `full`, `docs` и `release` (до 20 последних успешных запусков каждого режима без перезапуска из выборки 50), минуты раннеров по всем завершённым заданиям PR.
- `browser` при падении загружает артефакт `e2e-failure-<шард>`, `release.yml` — `release-diagnostics`.
- Локальные помощники не являются CI: `mise run pr-preflight` (обновляет `origin/main`, отклоняет отставшую ветку, показывает коммиты базы и пересечение файлов и подсказывает проверки, включая `check-operations` и `actionlint`), `mise run check-operations`, `mise run actionlint`, `mise run agent-doctor`, `mise run release-status`, `mise run production-status`, `mise run watch-ci`.
