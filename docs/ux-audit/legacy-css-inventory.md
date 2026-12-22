# Инвентаризация legacy CSS (F-16 / F-17 / F-08b)

База: `origin/main` `c55c3ac` (релиз 2.5.1). Область: все `apps/web/src/**/*.css` (33 файла, включая `journal/*.css`); `docs/design/theme.css` только сверялся как источник токенов и не изменялся. Документ фиксирует фактические значения до точечных правок follow-up и итоговые решения по шкале F-16.

Метод: статический разбор объявлений CSS, `node --test docs/ux-audit/measure.test.mjs`, замеры `docs/ux-audit/measure.mjs` на синтетической фикстуре и профильный `e2e/ux-scale.spec.mjs` (10 ширин × 2 темы, плотности, увеличение текста 150/200%, переходы оболочки). Массовая косметическая перепись не выполнялась: исправлены только подтверждённые нарушения контракта раздела 2 и найденные дефекты вёрстки.

## Итог follow-up

- Исправлены реальные нарушения размеров: `27px` select в мобильной шапке журнала, `40/42px` центральная кнопка «Операция» и кнопка добавления в журнале, `36px` триггеры дат в `as-of` и формах, `38px` настольные кнопки/поля (`topline`, `line`, `journal-tools`, `ledger-filters`, `period-control-editable`, `history`, `icon-button`), `29px` `summary` графика остатков на Главной, `32px` переключатель типа операции на телефоне и `select` без минимальной высоты.
- Все оставшиеся значения меньше `32px` — осознанно компактные элементы `24–32px` или подписи с большой областью клика; они перечислены ниже и в разделе «small44/small24».
- По сообщению матрицы baseline (ветка `opencode/ux-audit-matrix`) дополнительно исправлены: `.cal-cell[data-risk] .cal-move[data-direction='down']` переведён на `var(--risk)` — контраст подписи движения вниз в марте 2027 светлой темы стал ≥4.5:1; `.operation-form label.toggle` получил высоту 40px на десктопе и 44px на телефоне, а чекбоксы в нём — 24px (`effectiveSmall24=0`, `spacingConflict=0` в раскрытых «Дополнительных параметрах»); `.file-check summary` в экспорте получил цель 32px/44px (`effectiveSmall24=0` у трёх свёрнутых фильтров).
- Переходы оболочки: до `720px` включительно нижнее меню, `721–1199px` панель `72px`, от `1200px` панель `240px` со сворачиванием; `719/720`, `721`, `1199/1200` проверены в обеих темах.
- `small24=0`, `effectiveSmall24=0`, `spacingException` без конфликтов и review на всех проверенных ключевых экранах, включая плотности normal/compact/roomy.

## 1. Точки перелома: media и container queries

| Значение | Селектор / файлы | Назначение | Решение |
| --- | --- | --- | --- |
| `@media (max-width: 720px)` | 20 файлов: `style.css`, `workspace.css`, `navigation.css`, `calendar.css`, `dashboard.css`, `journal.css`, `journal/*.css`, `accounts.css`, `analytics.css`, `date-picker.css`, `goals.css`, `envelopes.css`, `credit.css`, `forecast.css`, `month-close.css`, `scenarios.css`, `snapshots.css`, `spending.css`, `telegram.css` | Единая граница телефонной оболочки: нижнее меню, отступы `clamp(16px,2vw,32px)`, 56px заголовок, мобильные размеры 44px и одноколоночные формы | Оставить осознанно: `720px` включительно; это согласовано с `navigation.tsx`, `fixtures.mjs`, `measure.test.mjs`; переход проверен на `719/720`, панель начинается с `721px` |
| `@media (width > 720px)` | `journal.css` | Скрытие мобильных дублей и закрепление боковой панели на широком экране | Оставить осознанно (дополняет `max-width:720px`) |
| `@media (min-width: 721px)` | `calendar.css` | Горизонтальная строка `gap-highlight` на широком экране | Оставить осознанно (дополняет `max-width:720px`) |
| `@media (min-width: 721px) and (max-width: 1199px)` | `workspace.css` | Узкая панель `72px` без подписей и сворачивания | Оставить осознанно; проверено на `721`, `768`, `1024`, `1199` |
| `@media (min-width: 1200px)` | `workspace.css` | Полная панель `240px` и сворачивание до `72px` | Оставить осознанно; проверено на `1200`, `1440`, `1920` |
| `@media (max-width: 1150px)` | `calendar.css`, `journal.css`, `workspace.css` | Календарь переходит в нижнюю шторку, скрываются боковые колонки и мобильный select журнала | Оставить осознанно; отдельная локальная граница контента, не пересекается с оболочкой `720/1200` |
| `@media (min-width: 1151px)` | `calendar.css`, `journal.css`, `workspace.css` | Комплементарные правила для широкого календаря/журнала и `scrollbar-gutter` | Оставить осознанно |
| `@media (720px < width <= 1150px)` | `journal.css` | Промежуточная раскладка журнала | Оставить осознанно |
| `@media (max-width: 920px)` | `dashboard.css` | Карточки Главной перестраиваются в две колонки | Оставить осознанно (совпадает с `--tile-columns:2` в `theme.css`) |
| `@media (min-width: 921px)` | `dashboard.css` | Широкие карточки Главной и двухколоночные настройки | Оставить осознанно |
| `@media (max-width: 859px)` | `admin.css`, `settings.css` | Настройки-список и карточки админки вместо таблицы/колонок | Оставить осознанно |
| `@media (max-width: 980px)` | `journal.css` | Скрытие декоративной иконки в строке журнала | Оставить осознанно (локальная оптимизация; кандидат на унификацию при следующем пересмотре журнала) |
| `@media (max-width: 740px)` | `auth.css` | Компактная шапка изолированного входа | Оставить осознанно (вход изолирован, вне `.workspace`) |
| `@media (max-width: 480px)` | `exchange.css`, `goals.css`, `telegram.css` | Узкие формы обмена, целей и Telegram | Оставить осознанно |
| `@media (max-width: 380px)` | `calendar.css`, `dashboard.css` | Микроправки отступов и сумм на 320–380px | Оставить осознанно |
| `@media (max-width: 360px)` | `workspace.css` | Скрытие текста логотипа и компактный топбар на 320px | Оставить осознанно |
| `@media (max-width: 360px) and (max-height: 600px)` | `calendar.css` | Компактные отступы календаря на низком экране | Оставить осознанно |
| `@media (prefers-reduced-motion: reduce)` | `style.css` | Отключение анимаций и переходов | Оставить осознанно |
| `@container admin-panel (max-width: 860px)` | `admin.css` | Таблица пользователей превращается в карточки | Оставить осознанно |
| `@container journal-table (max-width: 860px)` | `journal/journal-table.css` | Таблица журнала превращается в карточки с подписями | Оставить осознанно |
| `@container limits (max-width: 610px)` | `card-limits.css` | Компактная таблица лимитов | Оставить осознанно |
| `theme.css`: `max-width: 1199/1150/920/720` | `docs/design/theme.css` | Токены `--sidebar`, `--panel-padding`, `--tile-gap`, `--tile-columns`, размеры текста/заголовка | Не менять по условию задачи; значения согласованы с CSS оболочки |

## 2. Минимальные высоты и размеры контролов

Скан до правок: 25 уникальных записей `min-height`; из них 130 объявлений `44px`, 95 — `40px`, 19 — `36px`, 10 — `38px`, 6 — `42px`, 4 — `34px`, 23 — `var(--control-height)`, 28 — `var(--control-height-touch)`, 21 — `32px`, 5 — `var(--control-height-sm)`.

| Значение | Селектор | Назначение | Решение |
| --- | --- | --- | --- |
| `var(--control-height-sm)` = `32px` | `.control-sm`, `.button-sm`, `.button-icon.button-sm`, `.sync-indicator`, `.admin-open`, `.admin-table td button`, `.admin-copy`, `.cal-plus`, `.period-control-editable .period-icon-trigger`, `.picker-chip/.picker-tab/.picker-nav-btn/.picker-whole-year`, `.picker-close`, `.sidebar-toggle`, `.switcher button`, `.journal-copy-button`, `.journal-details-raw-toggle`, `.journal-reset-all`, `.journal-filter-close`, `.journal-match-toggle button`, `.journal-details-button`, `.home .loan-overdue button.plain` | Компактная настольная шкала `32px` | Оставить осознанно (допустимая компактная шкала раздела 2); `.admin-open` исправлен с `0` до `32px`, `.sync-indicator` — с `34px` до `32px`, `.picker-close` — с `30px` до `32px` |
| `var(--control-height)` = `40px` | `.control`, `.button`, `.button-icon`, `.cal-controls select/button`, `.cal-box summary`, `.calendar .cal-gaps > summary`, `.cal-gap-row`, `.topline button/.line button`, `.period-field .period-trigger`, `.period-control-editable`, `.period-input`, `.picker-day/.picker-month/.picker-apply/.picker-option/.picker-salary select/.picker-stepper`, `.journal-tools button/select`, `.ledger-filters input`, `.icon-button`, `.member button`, `.type-list button`, `.account-actions button`, `.journal-details-close`, `.journal-check` | Настольные контролы и раскрывающиеся строки | Унифицировано/исправлено: legacy-значения `34–39px` переведены на `40px` (см. строки `38/36/34px`), `42px` — на `40px` с мобильным `44px` |
| `var(--control-height-touch)` = `44px` | `.control-lg`, `.button-lg`, `.check-field`, `.dialog .dismiss` (мобильный), `.cal-actions button`, `.cal-panel-add`, `.cal-event-actions`, `.calendar .cal-gaps > summary`, `.calendar .cal-box summary`, `.cal-gap-row`, `.portfolio-toc a`, `.portfolio-section-toggle`, `.portfolio-section-actions button`, `.reports .comparison > summary`, `.settings-nav button`, `.settings-close`, `.settings-subnav button`, `.device-action`, `.tg-check`, `.nav-button`, `.workspace-nav .add-op`, `.home-quick .daily-actions > button`, `.home-tools button`, `.summary .line button`, `.home-title .line button`, `.portfolio-panel .choices button`, `.new-portfolio`, `.ledger .line button`, `.ledger-filters .switcher button`, `.mobile-select select`, `.calendar-notice button`, `.operation-form .switcher button` | Мобильная шкала и основные действия телефона | Оставить осознанно (мобильный контракт `44px`); исправлены `27/36/38/40/42px` элементы, ставшие `44px` на `max-width:720px` |
| `var(--journal-control-height)` = `40px` | `.journal-toolbar-row .period-field`, `.journal-control`, `.journal-button`, `.journal-search input` | Единая высота элементов журнала 0P | Оставить осознанно (локальный токен `journal-filters.css`, равен `--control-height`) |
| `var(--header)` = `64px` / `56px` | `.topline`, `.workspace > .topline` | Высота верхней панели | Оставить осознанно: 64px на широком, 56px на телефоне (токен `theme.css`) |
| `100dvh` | `body`, `.workspace`, `.workspace-sidebar`, `.dialog-drawer`, `.operation-form` | Полная высота динамического вьюпорта | Оставить осознанно |
| `490px` | `.auth-header` | Шапка изолированного входа | Оставить осознанно (только вход, не `.workspace`) |
| `100px` | `.cal-cell .cal-pick` | Высота дня месяца на десктопе | Оставить осознанно (ячейка календаря; ширина на 320px допустима по исключению раздела 2) |
| `88px` | `textarea`, `.admin-confirm textarea` | Многострочные поля | Оставить осознанно |
| `74px` / `54px` | `.ledger .ledger-row` / `.ledger .headings` | Строка и заголовок журнала на десктопе | Оставить осознанно |
| `68px` / `50px` | `.ledger-table .ledger-row` / `.ledger .headings` (мобильный) | Карточка и заголовок журнала на телефоне | Оставить осознанно |
| `60px` | `.cal-cell .cal-pick` (мобильный) | Высота дня месяца на телефоне | Оставить осознанно: ширина `36.6px` на 320px входит в исключение `24–43px`, высота `>=44px` |
| `48px` | `.workspace-sidebar > .portfolio-panel` (мобильный) | Минимальная высота строки портфелей | Оставить осознанно: фактическая высота растёт до `52px` при кнопках `44px` |
| `46px` | `:where(main:not(:has(.workspace))) input/button`, `.demo select` | Изолированный вход и демо-переключатель | Оставить осознанно (вне рабочего пространства) |
| `44px` (литералы) | `.daily-actions > button`, `.home-settings .toggle input`, `.cal-year button`, `.cal-actions button`, `.cal-panel-add`, `.cal-event button.secondary`, `.portfolio-toc a`, `.settings-nav button`, `.tg-*`, `.scenario-*`, `.snapshot-*`, `.month-close buttons`, `.dialog .dismiss` mobile, `.dialog-mobile-*` | Мобильные действия и крупные строки | Оставить осознанно; добавлены/унифицированы через `var(--control-height-touch)` в исправленных правилах |
| `42px` | `.date-picker label:not(.as-of) > .date-field .period-trigger`; `journal.css .ledger .line button, .workspace-nav .add-op` | Триггер даты в форме и кнопка добавления операции | Исправлено: форма даты — `40px` на десктопе/`44px` на телефоне; кнопка операции — `44px` на всех ширинах |
| `40px` (литералы) | `.home-tools`, `.widget-option`, `.notice button`, `.cal-controls`, `.cal-period`, `.picker-controls`, `.journal-toolbar`, `.device-actions .device-action`, `.settings-*`, `.scenario-*`, `.calendar-notice`, `.spreading` и др. | Основная настольная шкала | Оставить осознанно, где уже 40px; исправленные legacy-правила сведены к `var(--control-height)` |
| `38px` | `.topline button/.line button`, `.period-control-editable`, `.period-field .period-input`, `.ledger-filters input`, `.ledger-filters .period-trigger`, `.picker-apply/.picker-option/.picker-salary select`, `.account-actions button`, `.offline-workspace .topline button` | Наследие до унификации | Исправлено: `38px → 40px` (мобильные `44px`), у `period-control-editable` и полей — `40px` |
| `36px` | `.home-title .line button` (≤920), `.home-offers .notice-text`, `.as-of .date-field .period-trigger`, `.period-field .period-trigger`, `.horizon-picker .period-trigger`, `.journal-tools button/select`, `.member button`, `.type-list button`, `.icon-button`, `.picker-day/.picker-month/.picker-stepper`, `.journal-details-close`, `.journal-check`, `.date-picker .picker-close` (30) | Наследие до унификации | Исправлено: `36px → 40px` (кнопки/строки), `34px → 40px` у горизонта, `30px → 32px` у закрытия пикера; на мобильном — `44px` |
| `34px` | `.home-title .line button` (≤920), `.horizon-picker .period-trigger`, `.sync-indicator` | Наследие до унификации | Исправлено: `34px → 40px` у кнопок/горизонта, `34px → 32px` у индикатора синхронизации |
| `32px` (литералы) | `.cal-cell .cal-plus`, `.admin-copy`, `.admin-table td button`, `.journal-copy-button`, `.journal-details-raw-toggle`, `.journal-reset-all`, `.journal-filter-close`, `.journal-match-toggle button`, `.journal-details-button`, `.analytics-period .period-clear`, `.home .loan-overdue button.plain` | Компактные элементы | Оставить осознанно (24–32px допустимы); `.cal-plus` скрыт до hover/focus |
| `30px` | `.picker-popover .picker-close` | Закрытие календаря-поповера | Исправлено: `30px → 32px` (мобильный `44px`) |
| `26px` | `.period-control-editable .period-clear` | Очистка поля периода | Оставить осознанно: компактный элемент `24–32px`; на мобильном `44px` |
| `24px` | `.period-field .period-clear`, `.journal-chip button`, `.journal-grid tbody td` | Очистка периода, удаление чипа, минимум ячейки | Оставить осознанно: компактные `24–32px`; подписи/строки имеют большую область клика; на мобильном кнопки `44px` |
| `0` | `.cal-event button.plain`, `.cal-event .cal-event-main`, `.admin-open` (до правки), `.type-list` сбросы, `input[type=checkbox]` внутри label | Сброс глобальной высоты для вложенных/составных элементов | Оставить осознанно; `.cal-event` получает высоту по содержимому и остаётся ≥44px на мобильном; `admin-open` исправлен |

### Ключевые размеры (ширина/высота), не только `min-height`

| Значение | Селектор | Назначение | Решение |
| --- | --- | --- | --- |
| `40/32/44px` | `.button-icon`, `.button-icon.button-sm`, `.button-icon.button-lg` | Иконка-кнопка общей библиотеки | Оставить осознанно (токены `--control-height*`) |
| `40/44px` | `.dialog .dismiss` | Крестик диалога | Оставить осознанно: 40px на десктопе, 44px на телефоне; исправлен в follow-up `c8bfbc3`, контроль в `e2e/ui-components.spec.mjs` |
| `min(480px,100vw)` / `min(420/640/760px,95vw)` | `.dialog-drawer`, `.dialog`, `.dialog-sm/md/lg` | Ширины диалогов | Оставить осознанно |
| `36.6px × 60px` (320), `48.5px × 44px+` (390) | `.cal-grid .cal-pick` | Дни месяца | Оставить осознанно: ширина `24–43px` на 320px — документированное исключение раздела 2; высота `>=44px`; соседние дни не пересекаются (проверено `calendar-ux` и `ux-scale`) |
| `32px` | `.cal-cell .cal-plus` | Кнопка добавления в ячейке | Оставить осознанно: скрыта до hover/focus, компактная цель 32px с большой областью строки |
| `20px` / `24px` | `.toggle input`, `.tg-check input`, `.credit-check input`, `.check-field input`, `.history-item input`, `.series-check input` | Чекбоксы внутри подписей/строк | Оставить осознанно: `measure.test.mjs` фиксирует 20/24px поля; эффективная цель — label/строка ≥44px на телефоне и ≥40px на десктопе (`effectiveSmall24=0`, `spacingException` без конфликтов). Отдельный `small24` на ключевых экранах равен 0, потому что формы/фильтры с такими полями не раскрыты по умолчанию |
| `24%` / `34%` / `38%` | `.profile` (`max-width`), `.topline` | Почта в топбаре | Оставить осознанно: намеренное усечение `text-overflow: ellipsis`; доступное имя содержит полную почту; в проверке обрезки коротких подписей исключено |
| `clamp(16px, 2vw, 32px)` | `.workspace` (`--shell-padding`) | Внутренние отступы основной колонки | Оставить осознанно (раздел 2, проверено на 320–1920) |

## 3. Border-radius

До правок: 25 вариантов записи радиуса; правки follow-up радиусы не меняли (дефектов скругления не подтверждено).

| Значение | Селектор (примеры) | Назначение | Решение |
| --- | --- | --- | --- |
| `var(--control-radius)` (`10px`) | 49 правил: `.button`, `.control`, `.period-trigger`, `.cal-event`, `.cal-gap-row`, `.report-controls select`, `.portfolio-toc a`, `.settings-subnav button` fallback и др. | Базовое скругление контролов | Оставить осознанно (единый токен `10px`) |
| `var(--panel-radius)` (`17px` / `14px` мобильный) | `.sheet`, `.summary`, `.dialog`, `.settings-nav`, `.settings-content`, `.reports > .report-state`, `auth` | Скругление панелей и диалогов | Оставить осознанно (токен `theme.css`) |
| `var(--radius-sm)` (`8px`), `var(--radius-md)` (`10px`), `var(--journal-control-radius)` (`10px`) | `.comparison > summary`, `.trend-keys button`, `.home .loan-overdue`, `.journal-control`, `.journal-button`, `.journal-search input` | Локальные токены | Оставить осознанно; дублируют шкалу `8/10px` |
| `0` | 23 правила: `.ledger-row`, `.credit-row.plain`, `.scrim`, `.in-range` дни/месяцы, `.category-list button` | Сброс скругления у таблиц, полноширинных строк и подсветки диапазона | Оставить осознанно |
| `4px` | 9 правил: focus-visible у чекбоксов/целей, `.bar-fill`, `.journal-details-code`, `.choices i` | Мелкие акценты/фокус | Оставить осознанно |
| `5px` | `.danger-confirm label code` | Код в подтверждении | Оставить осознанно |
| `6px` | 6 правил: `.badge`, `.cal-number b`, `.journal-chip button`, `.ledger-open`, бейджи `spending` | Мелкие бейджи/кнопки | Оставить осознанно |
| `7px` | 4 правила: `.period-input-error`, `.journal-copy-button`, `.journal-check`, `.journal-match-toggle button` | Мелкие элементы журнала/пикера | Оставить осознанно |
| `8px` | 17 правил: `.picker-tab/.picker-nav-btn/.picker-stepper`, `.cal-cell` (мобильный), `.switcher button`, `.journal-details-close`, `.workspace-nav > button` (мобильный) | Компактные элементы | Унифицировать в будущем до `var(--radius-sm)` (значение совпадает); визуально не менялось |
| `9px` | 10 правил: `.period-input`, `.picker-chip/.picker-option/.picker-salary select`, `.settings-nav button`, `.workspace-nav > button` (мобильный), `.journal-match-toggle` | Локальные формы/навигация | Оставить осознанно (исторические 9px; не влияют на геометрию целей) |
| `10px` | 16 правил: `.period-trigger`, `.period-control-editable`, `.picker-tabs`, `.picker-month`, `.picker-apply`, `.history-detail` | Контролы | Унифицировать в будущем до `var(--control-radius)`; значение совпадает |
| `11px` | 4 правила: `.cal-year button`, `.cal-cell`, `.cal-box`, `.switcher` | Карточки календаря | Оставить осознанно |
| `12px` | 5 правил: `.admin-block-reason`, `.plan-info`, `.calendar-notice`, `.tg-events`, `.tg-flow` | Вложенные карточки/уведомления | Оставить осознанно |
| `13px` | 3 правила: `.tile button.stat`, `.add-op` мобильный | Карточки Главной и центральная кнопка | Оставить осознанно |
| `14px` | 3 правила: `.home-grid .tile`, `.home-offers`, `.gap-highlight` | Карточки Главной | Унифицировать в будущем до `var(--radius-lg)`; значение совпадает |
| `16px`, `16px 0 0 16px`, `16px 16px 0 0`, `18px`, `18px 18px 0 0`, `7px 7px 0 0` | `.dialog-drawer`, `.operation-form`, `.journal-details`, `.dialog-mobile-sheet`, `.picker-popover` (мобильный), `.cal-panel.expanded`, `.tg-card`, `.journal-filter-panel`, `.journal-check-all` | Боковые панели, шторки, верхние углы карточек | Оставить осознанно (формы шторок и панелей) |
| `50%` | 8 правил: `.series-marker`, `.cal-picker-day`, `.period-clear`, `.spinner`, точки графика | Круглые индикаторы/дни | Оставить осознанно |
| `999px` | `.admin-badge`, `.goal-progress`, `.journal-filter-count`, `.settings-subnav button` | Пилюли и прогресс | Оставить осознанно |
| `var(--control-radius, 10px)`, `var(--control-radius, 12px)` | `.admin-confirm textarea`, `.tg-link-button` | Fallback-значения | Унифицировать в будущем (убрать устаревшие fallback `12px`); поведение не менялось |
| `inherit` | `.goal-progress span` | Наследование радиуса прогресса | Оставить осознанно |

## 4. Размеры шрифтов

Токены `theme.css`: `--text-base: 14px`, `--text-small: 13px` (`12px` на телефоне), `--heading: 29px` (`23px`), `--section-heading: 18px` (`16px`), `--amount: clamp(21px,1.9vw,32px)` (`clamp(17px,5.2vw,24px)` на телефоне). Литералы ниже — локальная типографика экранов; массовая замена не выполнялась.

| Значение | Селектор (примеры) | Назначение | Решение |
| --- | --- | --- | --- |
| `var(--text-base)`, `var(--text-small)`, `var(--heading)`, `var(--section-heading)`, `var(--amount)` | `body`, `small`, `h1/h2`, `.summary strong`, заголовки экранов | Базовая типографика и адаптивные заголовки | Оставить осознанно (токены `theme.css`, не менять по условию) |
| `13px` (77 правил) | `.calendar`, `.cal-selects select`, `.cal-control-actions button`, `.report-grid .figure`, `.journal-control`, `.journal-grid`, `.settings-subnav button`, `.nav` mobile | Основной мелкий текст интерфейса | Оставить осознанно; дубли с `var(--text-small)` — кандидат на токенизацию при следующем пересмотре |
| `12px` (58 правил) | `.cal-cell .cal-pick`, `.cal-changes` (11px), `.admin-table th`, `.admin-open`, `.journal-grid th/td`, мобильные кнопки календаря/журнала | Компактные подписи, таблицы, мобильные действия | Оставить осознанно (мобильный `--text-small` = 12px) |
| `14px` (44 правила) | `.admin-table`, `.reports select`, `.comparison`, `.cal-box summary`, `.cal-gaps summary`, `.closing-chart` кнопки, `.home-title .as-of` | Контролы и подписи форм | Оставить осознанно; кандидат на `var(--text-base)` при унификации |
| `18px` (20 правил) | `.cal-period .plain`, `.cal-panel h2`, `.card-stats strong`, `.home-title h1` mobile, `.picker-close`, `.projection .earlier` | Крупные суммы/заголовки | Оставить осознанно |
| `16px` (17 правил) | `.tile h3`, `.gap-highlight` заголовок, `.journal-details-title`, `.report-grid .figure strong` mobile, `input`/`select` mobile | Заголовки карточек и поля ввода | Оставить осознанно: `16px` в полях телефона предотвращает зум iOS |
| `20px` (5 правил) | `.report-grid .figure strong`, `.journal-filter-close`, `.category span`, `.new-portfolio` свёрнутой панели | Крупные суммы/иконки | Оставить осознанно |
| `15px` (4 правила) | `.tile-gap strong`, `.journal-filter-panel-head strong`, `.month-close-step h3`, `.scenario-section h3` | Подзаголовки | Оставить осознанно |
| `11px` (10 правил) | `.cal-changes`, `.cal-move`, `.cal-event small`, `.period-input-error`, `.picker-tab`, `.picker-weekdays`, `.profile` mobile, `.portfolio-panel small` | Вторичные подписи и предупреждения | Оставить осознанно для вторичных подписей; F-16 фиксирует 20 текстовых узлов календаря `<12px` — отдельный кандидат на повышение при следующем пересмотре типографики |
| `11.5px` (3 правила) | `.picker-hint`, `.picker-limit`, `.picker-preview` | Подсказки и лимиты пикера | Оставить осознанно |
| `12.5px` (2 правила) | `.journal-grid tbody td`, `@container journal-table` td | Ячейки журнала | Оставить осознанно |
| `10px` (4 правила) | `.topline .badge`, `.admin-open`, `.sync-indicator`, `.portfolio-panel small` (мобильный) | Узкий топбар и подпись портфеля | Оставить осознанно: компактная шапка; доступное имя/подпись сохраняются; кандидат на пересмотр вместе с топбаром |
| `9px` (1 правило) | `.topline .badge` при `max-width:360px` | Бейдж администратора в очень узкой шапке | Оставить осознанно (только 320–360px; не основной контент) |
| `8px` (1 правило) | `.reports .ring-label` | Подпись процента в кольцевой диаграмме | Унифицировать в будущем (кандидат 11–12px); сейчас не менялось, чтобы не трогать график без задачи |
| `0` (4 правила) | `.workspace-nav .add-op span`, свёрнутая панель `.choices button`, `.portfolio-panel > button.plain` | Иконка без видимой подписи (доступное имя в `aria-label`) | Оставить осознанно |
| `clamp(10px, 2.7vw, 12px)` | `.workspace-sidebar .workspace-nav > button` (мобильный) | Подписи нижнего меню на 320–720px | Оставить осознанно; на 320px проверено отсутствие обрезки при 100% текста |
| `clamp(18px,2vw,24px)`, `clamp(17px,1.65vw,24px)`, `clamp(17px,1.7vw,26px)`, `clamp(20px,3vw,26px)` | `.home-title h1`, суммы карточек, `.room-values strong` | Адаптивные финансовые суммы | Оставить осознанно |
| `1.04em`, `inherit` | `.day-deficit`, `.admin-copy`, `.gap-highlight strong` | Относительные размеры | Оставить осознанно |
| `21px`, `22px`, `23px`, `24px`, `28px`, `36px` | `.navigation-link button[aria-pressed]`, `.journal-details-close`, `.wordmark`, `.auth-header .brand`, `.metrics strong`, `.auth-header .product` | Иконки/логотип/крупные суммы | Оставить осознанно |
| `overflow-wrap` (проверка переносов) | `overflow-wrap` пользовательских подписей | F-17 | Закрыто ранее: `break-word`/`normal`, `anywhere` только у 8 технических селекторов; проверяется `e2e/ux-followup-css.spec.mjs` |

## 5. Плотности normal / compact / roomy

| Значение | Селектор | Назначение | Решение |
| --- | --- | --- | --- |
| normal (по умолчанию) | `.sheet`, `.stat`, `.cal-box:not(.cal-gaps)`, `.tile-next`, `.tile-attention`: padding из `--panel-padding` (`21px`, ≤1150 `16px`); `.home-grid` gap из `--tile-gap` (`16px`, ≤1150 `10px`) | Обычная плотность из токенов темы | Оставить осознанно |
| `compact`: `padding: 9px`, `.home-grid gap: 6px` | `[data-density='compact'] .workspace :is(.sheet, .stat, .cal-box:not(.cal-gaps), .tile-next, .tile-attention)`, `[data-density='compact'] .workspace .home-grid` | Компактная плотность карточек Главной/календаря/счетов | Оставить осознанно; `.cal-gaps` исключён, чтобы список разрывов не получал двойной отступ |
| `roomy`: `padding: 21px`, `.home-grid gap: 16px` | `[data-density='roomy'] ...` те же селекторы | Просторная плотность | Оставить осознанно |
| `data-density` | `document.documentElement.dataset.density` (dashboard/preferences) | Пользовательская настройка плотности | Оставить осознанно; проверено normal/compact/roomy на 390 и 1440 в светлой и тёмной темах |

## 6. small44 / small24: остаточные сигналы и допустимые исключения

После точечных правок на ключевых экранах при 100% текста (`_probe`-замер на 320, 390, 719, 720, 768, 1024, 1199, 1200, 1440, 1920):

- `small24 = 0`, `effectiveSmall24 = 0`, `spacingException = { clear: 0, conflict: 0, review: 0 }` — на всех ключевых экранах/ширинах/плотностях из `e2e/ux-scale.spec.mjs`, на входе и в форме операции; `measure.test.mjs` подтверждает 7/7. В повторном прогоне матрицы CSV (211 состояний) `effectiveSmall24=0`, `spacingException=0` везде; после исправления чекбоксов в форме операции сырой `small24` остался только у 10 десктопных чекбоксов Telegram (эффективные области подписей дают 0).
- `small44`: `390px`, `719px` и `720px` — `0`; `320px` — `31` (только 31 ячейка календаря `36.6×60px`, документированное исключение раздела 2); `768–1920px` — только настольные контролы `40px` (пункты меню/панели, кнопки, поля, `summary`), компактные переключатели `32px` (`.switcher button` и `.operation-form .switcher button`) и нативные `select` высотой `43px` (фактическая высота шрифта/отступов выше минимальных `40px`). Нарушений «основное мобильное действие <44», «настольный контрол <40 вне компактной шкалы», «компактный элемент <32» в проверенных состояниях нет.

| Селектор / элемент | Размер | Причина | Решение |
| --- | --- | --- | --- |
| `nav.workspace-nav > button` (включая `.add-op`) | 44px высота, `.add-op` 44×44 | Нижнее меню и центральное действие | Исправлено: `.add-op` был 40×40, теперь 44×44; высота меню остаётся 52px (`<58px` в `mobile.spec`) |
| `.workspace-sidebar > .portfolio-panel .choices button`, `.new-portfolio`, `button.plain` | 44px | Компактная строка портфелей на телефоне | Исправлено с 36/40px до 44px |
| `.home-title .line button`, `.home-quick .daily-actions > button`, `.home-tools button`, `.summary .line button` | 44px мобильный / 40px десктоп | Основные действия Главной и счетов | Исправлено: 36px→44px, 34px→40px; `line button` 38px→40px |
| `.ledger .line .add-op`, `.ledger-filters .switcher button`, `.journal-tools-toggle`, `.mobile-select select` | 44px мобильный; `.mobile-select` 40px на планшете/десктопе | Тулбар и фильтры журнала | Исправлено: `select` был 27px, `add-op` 42px, switcher 40px; `journal-tools` 36→40px, поиск 38→40px |
| `.cal-control-actions > button`, `.cal-period > button/.period-trigger`, `.cal-controls select`, `.cal-box summary`, `.cal-gaps > summary`, `.cal-panel button.dismiss`, `.cal-event-actions` | 44px мобильный / 40px десктоп | Управление календарём и шторкой дня | Оставить/исправлено: мобильные 44px; кнопки тулбара при 200% текста переносятся (`flex-wrap: wrap`), подписи не режутся |
| `.cal-grid .cal-pick` | 36.6×60px на 320px; 48.5×60px на 390px | Дни месяца; исключение раздела 2 (ширина 24–43px) | Оставить осознанно, зафиксировать исключение |
| `.cal-cell .cal-plus` | 32×32px | Скрытая до hover/focus кнопка добавления | Оставить осознанно (компакт 32) |
| `.cal-box.closing-chart > summary` (Главная) | 40px десктоп / 44px мобильный | Раскрытие графика остатков | Исправлено: было 29px (`<32px`); теперь шкала 40/44 |
| `.topline button.profile` | 40px десктоп / 44px мобильный | Переход в настройки; длинный email усечён намеренно | Исправлено с 38/36px; усечение `.profile` не считается обрезкой подписи (полный email в `aria-label`), исключено из проверки |
| `.topline button.admin-open`, `.sync-indicator` | 32px | Компактные индикаторы/кнопка админа в шапке | Оставить осознанно (компакт 32); `admin-open` был без min-height (`~24px`), исправлен до 32; проверяется в админ-контексте |
| `.journal-tools button/select`, `.journal-search input`, `.journal-filter-section-head`, `.journal-check` | 40px десктоп / 44px мобильный | Инструменты и фильтры журнала | Исправлено/оставлено: `journal-check` 36→40, тулбар 36→40, поиск 38→40; на мобильном 44 |
| `.operation-form label.toggle` и его `input`, `.file-check summary` | 40/44px подписи и 24px чекбокс; summary 32/44px | Переключатели в дополнительных параметрах операции и свёрнутые фильтры экспорта | Исправлено по замечаниям матрицы: убраны `effectiveSmall24` и конфликты расстояний, `small24`/`spacingException` в этих состояниях нулевые |
| `.picker-popover .picker-close`, `.picker-chip/.picker-tab/.picker-nav-btn/.picker-whole-year` | 32px десктоп / 44px мобильный | Компактные контролы выбора даты | Оставить осознанно; `picker-close` 30→32; mobile 44 |
| `.picker-day`, `.picker-month`, `.picker-apply`, `.picker-option`, `.picker-salary select`, `.picker-stepper button/input` | 40px десктоп / 44px мобильный | Выбор дат/периодов | Исправлено с 36/38px; mobile 44 |
| `.period-field .period-clear` (24px), `.period-control-editable .period-clear` (26px), `.journal-chip button` (24px) | 24–26px десктоп / 44px мобильный | Компактные очистки/крестики внутри полей и чипов, подписи с большой областью клика | Оставить осознанно (допустимые 24–32px); на телефоне 44px |
| `.period-field .period-trigger`, `.as-of .date-field .period-trigger`, `label:not(.as-of) > .date-field .period-trigger`, `.horizon-picker .period-trigger` | 40px десктоп / 44px мобильный | Выбор даты/горизонта | Исправлено: 34/36/38/42px → 40px; mobile 44; `period-trigger-text` переносится без обрезки на 200% |
| `.icon-button`, `.member button`, `.type-list button`, `.account-actions button` | 40px десктоп / 44px мобильный | Вторичные действия счетов/истории | Исправлено с 36/38px до 40px; mobile 44 |
| `.history-item input` (24px), `.toggle input`/`.tg-check input` (20/24px), `.credit-check input` (20px), `.check-field input` (20px) | Поля 20–24px; label/строка 40/44px | Чекбоксы внутри подписи | Оставить осознанно: эффективная область нажатия — подпись/строка; `measure.test.mjs` фиксирует размеры |
| `.calendar-notice button` | 40px десктоп / 44px мобильный | Загрузка/отклонение производственного календаря | Исправлено mobile 44 (было 40) |
| `.settings-nav button`, `.settings-close`, `.settings-subnav button`, `.device-action`, `.app-copy`, `.app-details summary` | 40px десктоп / 44px ≤859px | Настройки | Оставить осознанно; проверено `settings-ui` |
| `.dialog .dismiss` | 40px десктоп / 44px мобильный | Закрытие диалога | Оставить осознанно (follow-up `c8bfbc3`) |
| `.operation-form .switcher button` | 44px мобильный / 32px десктоп | Тип операции | Исправлено: mobile 44 (было 32); desktop 32 — компактная шкала |
| `select` без явного размера | ранее 43px; теперь 40px десктоп / 44px мобильный | Часовой пояс и формы | Исправлено: глобальный `select` получил `min-height` из шкалы |
| `.profile` текст email | — | Намеренное `text-overflow: ellipsis` для длинной почты | Оставить осознанно; исключено из проверки «обрезки коротких подписей» |

## 7. Проверки и эталоны

- Статический инвентарь и точечные правки CSS: `workspace.css`, `dashboard.css`, `date-picker.css`, `journal.css`, `journal/journal-details.css`, `journal/journal-filters.css`, `series.css`, `history.css`, `accounts.css`, `admin.css`, `calendar.css`, `style.css`. Мобильный `.home-title.sheet` получил `padding: 0 12px` при прежнем `gap: 12px`, чтобы кнопки `44px` не выталкивали первый показатель за нижнее меню на `320×568`; проверено `home`, `mobile` и `pwa`.
- `node --test docs/ux-audit/measure.test.mjs` — 7/7; `small24=0`, `effectiveSmall24=0`, `spacingException` без конфликтов на реальных экранах и плотностях. Отдельные проверки добавлены в `e2e/ux-followup-css.spec.mjs`: контраст стрелок разрывов марта 2027 в светлой теме 1440 (WCAG-расчёт фактических `color`/`background`) и `measure()` для раскрытых «Дополнительных параметров» операции и трёх свёрнутых фильтров экспорта на 1440/390; полный axe-прогон основных экранов — `e2e/accessibility.spec.mjs` (`axe-core@4.10.3` в devDependencies).
- Профильные Playwright: `e2e/ux-scale.spec.mjs` (матрица 10 ширин × 2 темы, вход/диалог операции, переходы 719/720/721 и 1199/1200, плотности normal/compact/roomy на 390/1440, увеличение текста 150/200%), а также существующие `ux-followup-css`, `mobile`, `navigation`, `pwa`, `visual`.
- Визуальные эталоны: обновлены 46 затронутых `*-win32.png` из `e2e/visual.spec.mjs-snapshots` (не изменился только `calendar-1440x900` в обеих темах). Для Linux-workflow нужно обновить соответствующие 46 `*-linux.png`: `accounts-*`, `analytics-*`, `operations-*`, `overview-*`, `operation-form-*` для `375x812`, `390x844`, `768x1024`, `1440x900` в темах `light`/`dark`; `calendar-*` для `375x812`, `390x844`, `768x1024` в темах `light`/`dark`. Дополнительно из-за `min-height:44px` у мобильного `select` затронуты Linux-эталоны `settings-visual.spec.mjs-snapshots/settings-390x844-{light,dark}-scenarios-linux.png` (у `settings-visual` нет win32-эталонов); `journal-visual` не затронут.
