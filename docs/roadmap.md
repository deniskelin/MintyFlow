# Дорожная карта MintyFlow

Версии соответствуют [этапам GitHub](https://github.com/deniskelin/MintyFlow/milestones). [Спецификация](specification.md) определяет три контрольные точки — 0.4.0 для ручного планирования, 0.7.0 для функционального MVP и 1.0.0 для стабильного семейного использования.

| Версия | Результат |
|---|---|
| [0.1.0](https://github.com/deniskelin/MintyFlow/milestone/1) | [Запуск через mise и Compose](guides/deployment.md), базовые проверки CI, регистрация, [вход и управление сессиями](architecture/architecture.md#регистрация-и-вход) |
| [0.2.0](https://github.com/deniskelin/MintyFlow/milestone/2) | [Портфели](features/portfolios.md), приглашения, роли, [счета](features/accounts.md) и правила учёта |
| [0.3.0](https://github.com/deniskelin/MintyFlow/milestone/3) | [Журнал операций](features/operations.md), ввод плана, подтверждения, переводы, возвраты и комиссии |
| [0.4.0](https://github.com/deniskelin/MintyFlow/milestone/4) | [Прогноз](features/financial-planning.md) на 12 месяцев по умолчанию и до 36 месяцев, внутридневные разрывы и показатель «Можно потратить». Декабрьский пример воспроизводится с ручным вводом переводов |
| [0.5.0](https://github.com/deniskelin/MintyFlow/milestone/5) | [Регулярные операции](features/recurring-operations.md), переносы, исключения, паузы и производственный календарь России |
| [0.6.0](https://github.com/deniskelin/MintyFlow/milestone/6) | [Кредитные счета](features/credit-accounts.md), расчёт обязательств, повторные снятия и предупреждения |
| [0.7.0](https://github.com/deniskelin/MintyFlow/milestone/7) | [Календарь](features/calendar.md), прогноз по дням, переносы платежей и список разрывов |
| [0.8.0](https://github.com/deniskelin/MintyFlow/milestone/8) | [Главная и аналитика](features/dashboard-and-analytics.md), персональные виджеты, графики и сравнение плана с фактом |
| [0.9.0](https://github.com/deniskelin/MintyFlow/milestone/9) | Импорт Excel и CSV, экспорт XLSX, CSV и JSON, стабилизация |
| [1.0.0](https://github.com/deniskelin/MintyFlow/milestone/10) | Первая стабильная версия для семейного использования |
| [1.0.1](https://github.com/deniskelin/MintyFlow/milestone/11) | Устойчивость обновлений, внешние резервные копии и проверки локальной и продакшен-среды |

Первоочередная задача интерфейса — [прямой переход из финансового обзора в прогноз на десктопе](https://github.com/deniskelin/MintyFlow/issues/91).

## Проверочный сценарий

При начальном остатке 300 000 ₽ в [декабрьском примере](features/credit-accounts.md#повторяемое-снятие) прогноз показывает нехватку 50 000 ₽ после погашения 13 декабря. После снятия в тот же день остаётся 50 000 ₽, к концу месяца — 250 000 ₽. Доход составляет 160 000 ₽, расход — 50 000 ₽. С версии 0.4.0 этот пример проверяет расчёты, затем используется для проверки кредитных правил, календаря и аналитики.

Для приёмки 1.0.0 запустите `mise run test`, `mise run test-backup`, `node --test infrastructure/release/update.test.mjs` и `pnpm e2e` с установленным Chromium для Playwright. [Сценарии счетов](../e2e/accounts.spec.mjs) проверяют операции со счетами и доступ участника с правами просмотра. [Декабрьский пример](../e2e/december.mjs) проверяет прогноз, переход из предупреждения в календарь и аналитику при ширине экрана 390 и 1440 пикселей. После [выпуска](guides/development.md#выпуск-версии) проверьте [установку и возврат к резервной копии](guides/deployment.md#обновления) на отдельном экземпляре.

## За пределами первой стабильной версии

- [Центр уведомлений](features/notification-center.md) объединяет входящие, настройки портфелей и Telegram. Дальнейшие [этапы](features/notifications.md) включают расширение каталога, сводки и пользовательские правила.

- Альтернативные сценарии, снимки плана, валютная конвертация и [проработка бюджетов и резервирования](https://github.com/deniskelin/MintyFlow/issues/1).
- Банковские карты как отдельные платёжные инструменты, детальное ежедневное начисление процентов, автоматические графики погашения обычных кредитов и пользовательские производственные календари.
- [Почтовые уведомления](https://github.com/deniskelin/MintyFlow/issues/3), восстановление по почте, push-уведомления PWA и экспорт PDF. Telegram-бот и Web App уже доступны — см. [описание](features/telegram.md).
- Офлайн-режим и синхронизация: [согласованный дизайн и этапы](features/offline.md), [архитектурное решение](adr/0003-offline-mode.md). Реализация разбита на три этапа — офлайн-чтение, очередь команд и конфликты, биометрическая разблокировка.
- [Сохранение зашифрованных резервных копий в отдельный чат Telegram](https://github.com/deniskelin/MintyFlow/issues/80) — дальний бэклог без привязки к релизу. Ключ восстановления хранится отдельно.
