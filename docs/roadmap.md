# Дорожная карта MintyFlow

## План до 2.0

[Карта проекта #240](https://github.com/deniskelin/MintyFlow/issues/240) объединяет [согласованные решения](product-direction.md), пять спецификаций и задачи с зависимостями. Этапы задают порядок выпуска. Независимые части можно готовить параллельно. Номера промежуточных версий и даты не назначены.

| Этап | Результат | Задачи |
|---|---|---|
| 1 | Дизайн-система, формы и навигация | [#241](https://github.com/deniskelin/MintyFlow/issues/241), [#242](https://github.com/deniskelin/MintyFlow/issues/242) |
| 2 | Главная и персонализация | [#243](https://github.com/deniskelin/MintyFlow/issues/243), [#244](https://github.com/deniskelin/MintyFlow/issues/244) |
| 3 | Добровольное знакомство и деморежим | [#245](https://github.com/deniskelin/MintyFlow/issues/245), [#246](https://github.com/deniskelin/MintyFlow/issues/246), [#247](https://github.com/deniskelin/MintyFlow/issues/247) |
| 4 | Договоры, графики и исполнение | [#248](https://github.com/deniskelin/MintyFlow/issues/248), [#249](https://github.com/deniskelin/MintyFlow/issues/249), [#250](https://github.com/deniskelin/MintyFlow/issues/250), [#251](https://github.com/deniskelin/MintyFlow/issues/251), [#252](https://github.com/deniskelin/MintyFlow/issues/252), [#253](https://github.com/deniskelin/MintyFlow/issues/253) |
| 5 | Досрочное погашение, демо и офлайн | [#254](https://github.com/deniskelin/MintyFlow/issues/254), [#255](https://github.com/deniskelin/MintyFlow/issues/255), [#256](https://github.com/deniskelin/MintyFlow/issues/256) |
| 6 | Карты, льготные периоды и лимиты | [#257](https://github.com/deniskelin/MintyFlow/issues/257), [#258](https://github.com/deniskelin/MintyFlow/issues/258), [#259](https://github.com/deniskelin/MintyFlow/issues/259) |
| 7 | Стратегии погашения долгов | [#260](https://github.com/deniskelin/MintyFlow/issues/260) |
| 8 | Сквозная приёмка и выпуск 2.0 | [#262](https://github.com/deniskelin/MintyFlow/issues/262) |

### Спецификации

- [Интерфейс и персонализация](v2/ui.md)
- [Первое знакомство и демонстрация](v2/intro.md)
- [Кредиты и займы](v2/loans.md)
- [Льготные периоды и лимиты карт](v2/cards.md)
- [Проверка обновления и выпуск](v2/release.md)

## Уже реализовано после 1.0.1

В линии 1.x появились [снимки](snapshots.md), [сценарии](scenarios.md), [конверты](envelopes.md), [цели](goals.md), [Telegram](telegram.md), [офлайн-режим](offline.md) и администрирование. Подробности выпусков — в [истории изменений](../CHANGELOG.md). Таблица ниже описывает первоначальный план.

## Этапы первой стабильной версии

Версии соответствуют [этапам GitHub](https://github.com/deniskelin/MintyFlow/milestones). [Спецификация](specification.md) определяет три контрольные точки — 0.4.0 для ручного планирования, 0.7.0 для функционального MVP и 1.0.0 для стабильного семейного использования.

| Версия | Результат |
|---|---|
| [0.1.0](https://github.com/deniskelin/MintyFlow/milestone/1) | [Запуск через mise и Compose](deployment.md), базовые проверки CI, регистрация, [вход и управление сессиями](architecture.md#регистрация-и-вход) |
| [0.2.0](https://github.com/deniskelin/MintyFlow/milestone/2) | [Портфели](portfolios.md), приглашения, роли, [счета](accounts.md) и правила учёта |
| [0.3.0](https://github.com/deniskelin/MintyFlow/milestone/3) | [Журнал операций](operations.md), ввод плана, подтверждения, переводы, возвраты и комиссии |
| [0.4.0](https://github.com/deniskelin/MintyFlow/milestone/4) | [Прогноз](financial-planning.md) на 12 месяцев по умолчанию и до 36 месяцев, внутридневные разрывы и показатель «Можно потратить». Декабрьский пример воспроизводится с ручным вводом переводов |
| [0.5.0](https://github.com/deniskelin/MintyFlow/milestone/5) | [Регулярные операции](recurring-operations.md), переносы, исключения, паузы и производственный календарь России |
| [0.6.0](https://github.com/deniskelin/MintyFlow/milestone/6) | [Кредитные счета](credit-accounts.md), расчёт обязательств, повторные снятия и предупреждения |
| [0.7.0](https://github.com/deniskelin/MintyFlow/milestone/7) | [Календарь](calendar.md), прогноз по дням, переносы платежей и список разрывов |
| [0.8.0](https://github.com/deniskelin/MintyFlow/milestone/8) | [Главная и аналитика](dashboard-and-analytics.md), персональные виджеты, графики и сравнение плана с фактом |
| [0.9.0](https://github.com/deniskelin/MintyFlow/milestone/9) | Импорт Excel и CSV, экспорт XLSX, CSV и JSON, стабилизация |
| [1.0.0](https://github.com/deniskelin/MintyFlow/milestone/10) | Первая стабильная версия для семейного использования |
| [1.0.1](https://github.com/deniskelin/MintyFlow/milestone/11) | Устойчивость обновлений, внешние резервные копии и проверки локальной и продакшен-среды |

## Проверочный сценарий

При начальном остатке 300 000 ₽ в [декабрьском примере](credit-accounts.md#повторное-снятие) прогноз показывает нехватку 50 000 ₽ после погашения 13 декабря. После снятия в тот же день остаётся 50 000 ₽, к концу месяца — 250 000 ₽. Доход составляет 160 000 ₽, расход — 50 000 ₽. С версии 0.4.0 этот пример проверяет расчёты, затем используется для проверки кредитных правил, календаря и аналитики.

Для приёмки 1.0.0 запустите `mise run test`, `mise run test-backup`, `node --test infrastructure/release/update.test.mjs` и `pnpm e2e` с установленным Chromium для Playwright. [Семейный сценарий](../e2e/portfolios.spec.mjs) проверяет доступ участников к портфелю. [Декабрьский пример](../e2e/december.mjs) проверяет прогноз, переход из предупреждения в календарь и аналитику при ширине экрана 390 и 1440 пикселей. После [выпуска](development.md#выпуск-версии) проверьте [установку и возврат к резервной копии](deployment.md#обновления) на отдельном экземпляре.

## За рамками согласованного плана 2.0

Валютная конвертация, банковские карты как отдельные платёжные инструменты, пользовательские производственные календари, [почтовые уведомления](https://github.com/deniskelin/MintyFlow/issues/3), восстановление по почте, push-уведомления PWA, экспорт PDF и [резервные копии в Telegram](https://github.com/deniskelin/MintyFlow/issues/80) остаются отдельными направлениями без назначенного релиза.
