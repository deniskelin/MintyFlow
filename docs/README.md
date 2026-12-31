# Документация MintyFlow

[Обзор проекта](../README.md) · [Спецификация](specification.md) · [Словарь](../GLOSSARY.md) · [Дорожная карта](roadmap.md)

## Установка и сопровождение

- [Развернуть локально, настроить HTTPS, обновить или восстановить данные](guides/deployment.md)
- [Эксплуатировать продакшен](production.md) и [проверить эксплуатационные сценарии](ops/)
- [Разобрать ошибки Docker, сети и сборки](agents/diagnostics.md)

## Работа с финансами

| Задача | Материалы |
| --- | --- |
| Начать работу | [Интерфейс](features/interface.md), [демо-кабинет](features/demo-cabinet.md), [главная и аналитика](features/dashboard-and-analytics.md), [выбор периода](features/date-period-picker.md) |
| Настроить совместный доступ | [Портфели](features/portfolios.md), [счета](features/accounts.md), [кредитные счета](features/credit-accounts.md) |
| Записать движение денег | [Операции](features/operations.md), [регулярные операции](features/recurring-operations.md), [календарь](features/calendar.md) |
| Составить бюджет | [Планирование](features/financial-planning.md), [конверты](features/envelopes.md), [цели](features/goals.md) |
| Сравнить планы | [Сценарии](features/scenarios.md), [снимки](features/snapshots.md) |
| Работать вне браузера | [Офлайн-режим](features/offline.md), [Telegram](features/telegram.md) |
| Следить за сроками и рисками | [Центр уведомлений и подписки](features/notification-center.md) |

## Разработка

- [Техническое задание на центр уведомлений и настройку каналов](features/notifications.md)
- [Техническое задание на раздел «Администрирование»](features/administration.md)
- [Сборка, проверки и выпуск версий](guides/development.md)
- [Карта CI, проверок и релиза](agents/ci.md)
- [Параллельная разработка и синхронизация с main](agents/parallel-workflow.md)
- [Архитектура](architecture/architecture.md), [типобезопасность](architecture/type-safety.md) и [архитектурные решения](adr/README.md)
- [Путь экранов и маршруты](features/screen-path.md): [карта путей](features/screen-path-map.md) и [план реализации](features/screen-path-plan.md)
- [Инструкции агентам](../AGENTS.md) и [справочные материалы](agents/)
- [Эталонные иконки приложения](design/app-icons.md)
- [Приёмка](acceptance/README.md), [дизайн](design/) и [план переработки журнала действий](features/audit-journal-plan.md)

## Проверки интерфейса

22 декабря 2026 года · [Аудит](ux-audit/2026-12-22/ux-audit-2026-12-22-v2.md) · [План](ux-audit/2026-12-22/ux-improvement-plan-2026-12-22-v2.md) · [Отчёт](ux-audit/2026-12-22/ux-improvement-report-2026-12-22-v2.md) · [Повторные замеры](ux-audit/2026-12-22/re-run-2026-12-22-v2.md)

[Инструменты измерений](ux-audit/) и [инвентаризация CSS](ux-audit/legacy-css-inventory.md) доступны отдельно.
