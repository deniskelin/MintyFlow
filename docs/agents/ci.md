# CI, проверки и релиз

Карта GitHub Actions и локальных обёрток. Детали команд и правил — в [разработке](../guides/development.md), [политике выпуска](../production.md#политика-выпуска) и [диагностике](diagnostics.md).

## Где выполняются workflow

Все workflow запускаются на GitHub-hosted `ubuntu-latest` либо на опциональном self-hosted runner, если в переменной репозитория `MINTYFLOW_RUNNER` задан его label. Внутри runner'ов тесты и сборки идут в Docker Compose; отдельного CI-сервера нет. Прод-сервер деплоится по SSH из `production.yml` и сам CI не запускает.

## Workflow по этапам

| Этап | Workflow | Триггер | Что делает |
| --- | --- | --- | --- |
| Заголовок PR | `title.yml` | `pull_request` opened/edited/reopened/synchronize | Проверяет Conventional Commits |
| Документация | `docs.yml` | PR с изменениями Markdown/конфигов документации, вручную | `docs.mjs` |
| UX-замеры | `ux-measurements.yml` | PR с изменениями `docs/ux-audit/*.mjs` | Тесты измерений и матрицы |
| Проверки PR | `checks.yml` | `pull_request`, `workflow_call`, вручную | `scope` выбирает режим `full`, `docs` или `release`; обязательный агрегат `checks` |
| Метрики CI | `ci-metrics.yml` | `workflow_run` после `Проверки MintyFlow` по PR, вручную | Пишет отчёт в Actions Summary, не блокирует merge |
| Релиз | `release.yml` | `push` в `main`, вручную по тегу | Release Please, `verify`, публикация образов в GHCR, запуск продакшена |
| Продакшен | `production.yml` | `workflow_dispatch` из `main` | Проверяет тег и SHA, деплоит по SSH, smoke и откат при ошибке |
| Мониторинг | `monitor.yml` | только вручную | Проверяет прод и отправляет webhook; постоянный мониторинг — systemd/cron на сервере |
| Эталоны | `visual-baselines.yml` | только вручную | Снимает Linux-скриншоты и отдаёт артефактом |

## Режимы `checks.yml`

- `full`: `quality`, `backend`, `operations`, `scripts`, `weights`, `browser` (5 шардов) и агрегат `checks`.
- `docs`: только `docs_check` для PR, меняющего исключительно `*.md`.
- `release`: только `release_check` для релизного PR Release Please или коммита релиза, отличающегося от первого родителя только `version.txt`, `CHANGELOG.md` и `.github/.release-please-manifest.json`; проверяет метаданные релиза и документацию. При любом другом diff запускается `full`.

Браузерные сценарии делятся на 5 групп по замерам из `infrastructure/checks/browser-times.json`; свежие замеры `weights` берёт из последнего успешного PR-прогона. Кэш Docker-слоёв разделён по job'ам: backend экспортирует слои api/web/migrate/test/checks, browser — отдельный кэш с Playwright.

## Релиз и прод

1. PR сливается squash-мержем в `main`; push запускает `release.yml`.
2. Release Please обновляет релизный PR; его `checks` идёт в режиме `release`.
3. После слияния релизного PR `release.yml` проверяет тег и `verify` на коммите тега (быстрый режим `release`, если diff только в метаданных релиза, иначе полный `checks.yml`), публикует три образа и `images.txt`.
4. `release.yml` запускает `production.yml`; после деплоя workflow проверяет прод smoke-тестом с авторизацией.

## Метрики и артефакты

- `ci-metrics.yml` пишет в Summary запуска: длительность, медиану и P95 по последним 20 успешным PR-прогонам, минуты раннеров по запускам PR.
- `browser` при падении загружает артефакт `e2e-failure-<шард>`, `release.yml` — `release-diagnostics`.
- Локальные помощники не являются CI: `mise run pr-preflight` (обновляет `origin/main`, отклоняет отставшую ветку и подсказывает проверки), `mise run agent-doctor`, `mise run release-status`, `mise run production-status`, `mise run watch-ci`.
