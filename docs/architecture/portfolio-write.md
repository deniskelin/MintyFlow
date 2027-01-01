# Целевая архитектура: шов записи портфеля и объявление событий журнала

Документ фиксирует целевую архитектуру для задач [#346](https://github.com/deniskelin/mintyflow/issues/346) и [#347](https://github.com/deniskelin/mintyflow/issues/347) — шагов 01 и 02 карты [#345](https://github.com/deniskelin/mintyflow/issues/345). Реализация не меняет HTTP-контракты, формат событий журнала действий и поведение предпросмотров; это внутренняя перестройка шва.

Опирается на [ADR 0002](../adr/0002-plan-mutated-on-write.md), [ADR 0003](../adr/0003-offline-mode.md), [ADR 0006 об администраторе и журнале](../adr/0006-admin-without-financial-access.md) и [ADR 0008](../adr/0008-device-registry-and-audit-binding.md).

## Проблема

Протокол записи портфеля реализован дважды:

- `apps/api/src/portfolio-request-interceptor.ts` (`runTransaction`) — для HTTP-маршрутов;
- `apps/api/src/plan.ts` (`writePortfolios`) — для Telegram и `danger`.

Оба выполняют один и тот же порядок: транзакция с таймаутом 20 000 мс, идемпотентность через `SyncCommand`, мутация, актуализация плана затронутых портфелей, запись журнала действий, сохранение результата команды и проверка кэша после ошибки. Обработка `PortfolioRollback` при этом есть только в HTTP-протоколе.

Событие журнала действий выводится из URL в `apps/api/src/portfolio-audit.ts` (`routeEvent`): большой `switch` по пути Express-маршрута повторно разбирает тело и результат и при неизвестном маршруте молча возвращает `null`. Из-за этого:

- переименование или разделение маршрута может незаметно убрать событие или изменить метаданные;
- часть реальных мутаций сейчас не журналируется: `credit/:id/spend`, `loans/:id/prepayment/apply`, `debt-strategies/apply`, подтверждение операции из Telegram; путь `:id/lifecycle` не совпадает с ожидаемым в `switch` `:portfolioId/lifecycle`;
- предпросмотры и чтения полагаются на промах в `switch`, а не на явное решение.

## Целевая граница

Единственный модуль, открывающий транзакцию записи существующего портфеля (портфеля, его операций, плана и связанных сущностей), — `apps/api/src/portfolio-write.ts`. Он владеет:

- транзакцией с фиксированным таймаутом 20 000 мс;
- идемпотентностью и кэшем результата `SyncCommand`;
- актуализацией плана каждого затронутого портфеля;
- проверкой и записью объявленного события журнала действий в той же транзакции;
- обработкой `PortfolioRollback`;
- восстановлением закэшированного результата после ошибки транзакции.

HTTP-маршруты, Telegram, `danger` и системная очистка корзины вызывают этот модуль. Интерцептор `PortfolioRequestInterceptor` оставляет себе только разбор HTTP-запроса: сессию, роль, блокировку портфеля, формирование `SyncCommandContext` и контекста `PortfolioRequest`. Дублирующего протокола в `portfolio-request-interceptor.ts` и `plan.ts` нет; перегрузки `writePortfolios` и type guard `isWriteAudit` удаляются.

Исключения из шва зафиксированы в ADR 0002 и не меняются:

- создание портфеля, выбор портфелей и intro/onboarding пользователя;
- чтение и редкое продление горизонта повторений через шов чтения;
- пользовательские и агрегирующие чтения (списки, прогноз, аналитика, экспорт, проекция);
- отдельные транзакции аутентификации, безопасности, устройств, администрирования и настроек Telegram, которые не являются записью данных портфеля.

### Расширения шва для системных операций, `cleanup` и проверки доступа до кэша

Для фонового притока (`docs/features/bank-ingestion.md`, ADR 0020), правил распределения (`docs/features/allocation-rules.md`, ADR 0021) и всех идемпотентных маршрутов контракт `writePortfolio` расширяется единым образом:

```ts
type PortfolioWriteActor =
  | { kind: 'user'; userId: string }
  | { kind: 'system'; source: 'ingest' | 'allocation'; referenceId?: string | null };

type PortfolioWriteMode = 'default' | 'cleanup';

type PortfolioWriteAccess = {
  portfolioIds: string[];                 // целевые портфели вызова (явные)
  requiredRole: 'owner' | 'manager' | 'any'; // any — для системного/cleanup по правилам режима
  allowArchived?: boolean;                // true только для mode='cleanup'
};

type PortfolioWriteParams<T> = {
  db: Database;
  actor: PortfolioWriteActor;             // actorId пользователя = actor.userId
  access: PortfolioWriteAccess;           // обязателен; проверяется до beginSyncCommand
  precheck?: (tx: Prisma.TransactionClient) => Promise<void>; // доп. проверка мандата/блокировок до кэша
  command?: SyncCommandContext | SystemCommandContext; // для system — SystemCommand namespace
  preview?: boolean;
  mode?: PortfolioWriteMode;              // default: 'default'
  mutate: (tx: Prisma.TransactionClient, write: PortfolioWriteScope) => Promise<T>;
};
```

- **Проверка доступа до кэша** выполняется в одной транзакции до `beginSyncCommand`: по `access.portfolioIds` проверяются активность актора/членства, требуемая роль, `archived` (если `allowArchived` не true — `403`/`404`), блокируются портфели в установленном порядке; `precheck` для системного/cleanup проверяет мандат `authorizedBy`/документ. Только после этого ищется сохранённый результат в `SyncCommand`/`SystemCommand`. HTTP-адаптер передаёт `portfolioIds` из маршрута, роль из декоратора и `allowArchived` из `mode='cleanup'`; мультипортфельные вызовы перечисляют все затронутые портфели; системные вызовы передают `actor.kind='system'`, `access` с целевым портфелем и `precheck`, который блокирует портфель/строку запуска и проверяет мандат. Поэтому понижение роли/отзыв доступа/архивация до повтора запроса дают `403`/`404`, а не возврат кэшированного результата.
- В режиме `default` поведение прежнее: `actorId` пользователя обязателен, журнал и уведомления используют его; для `actor.kind = 'system'` в `AuditEvent` пишется `actorId = null`, системные ключи идемпотентности хранятся в `SystemCommand(key, endpoint, bodyHash, response, createdAt)` с namespace `system:<source>:<portfolioId>`; системный вызов обязан внутри `precheck`/`mutate` заблокировать портфель (порядок: портфель → запуск/документ → строки), чтобы `touchedPortfolios`/`actualizePlan`/аудит получили `portfolioIds`; demo-портфели для системных вызовов запрещены (`demo_forbidden`).
- В режиме `cleanup` (только `INGEST_DISCARD` и только для удаления pending-документов притока) разрешён архивный портфель (`allowArchived=true`): проверяется роль владельца/управляющего без запрета архива, блокируется портфель/документ, **не вызывается** `actualizePlan` и не создаются уведомления (`NotificationJob`), финансовые мутации (операции/счета/контракты) в `mutate` запрещены проверкой типа; событие журнала объявляется ровно одно (`ingest.document.discard`) через `declareAudit`; `touchedPortfolios` в этом режиме формируется из заблокированного портфеля вручную, чтобы аудит получил `portfolioIds`.
- Идемпотентность, `PortfolioRollback`, `declareAudit`/`declareNoAudit` fail-closed, восстановление кэша и таймаут 20 000 мс сохраняются для обоих режимов. Отдельные job-транзакции (аренда, `SUGGESTED`, выдача `previewToken`) не являются записью данных портфеля и идут мимо шва без аудита.
- Изменения контракта покрываются интеграционными тестами шва: проверка роли/архива/членства до кэша (повтор ключа после понижения роли/архивации → `403`/`404`, не кэш); системный актор с `actorId=null` и `SystemCommand`; `touchedPortfolios`/`actualizePlan`/аудит при системном вызове; `cleanup` в архивном портфеле без `actualizePlan`/уведомлений; demo-forbidden; повтор идемпотентности без второго события; мультипортфельные вызовы со всеми `portfolioIds` в `access`.

## Контракт модуля записи

Один вход — функция с одним объектом параметров (см. единый `PortfolioWriteParams` выше; отдельного второго типа с `actorId: string` нет):

```ts
type PortfolioAuditEvent = {
  category: string;
  action: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  targetUserId?: string;
  deviceId?: string | null;
};

type PortfolioWriteScope = {
  declareAudit(event: PortfolioAuditEvent): void;
  declareNoAudit(): void;
};

writePortfolio<T>(params: PortfolioWriteParams<T>): Promise<T>;
```

`actorId`, `portfolioIds` и `deviceId` по умолчанию подставляет модуль: `portfolioIds` берутся из `touchedPortfolios(tx)` (портфели, заблокированные в транзакции), `deviceId` — из контекста текущего аудита (`currentAuditDevice()`), если объявление явно не задало `null`. `PortfolioRollback` экспортируется рядом с модулем записи.

### Порядок внутри транзакции

1. Открыть `$transaction` с `timeout: 20000`.
2. **Проверка текущего доступа до кэша идемпотентности.** До `beginSyncCommand` проверить активность актора/членства, текущую роль (владелец/управляющий для записи; наблюдатель — `403`), статус портфеля/архивность (кроме явного `mode='cleanup'`/системных правил), блокировку портфеля/строки запуска по установленному порядку. Понижение роли, отзыв доступа или архивация до повтора запроса дают `403`/`404`, а не возврат сохранённого результата из кэша. Для `mode='cleanup'` проверяется владелец/управляющий без запрета архива; для системного актора проверяется активный портфель и мандат источника.
3. Если передан `command` — вызвать `beginSyncCommand(tx, command)`. Если команда уже выполнена, вернуть сохранённый результат без мутации, актуализации и нового события журнала. Несовпадение `bodyHash` при том же ключе — `409 Conflict`. Проверка шага 2 уже выполнена и для повтора.
4. Создать область объявления события (`PortfolioWriteScope`) для этого вызова.
5. Выполнить `mutate(tx, write)` — вся мутация и подготовка адаптера (повторная проверка/блокировка под актуальным состоянием, публикация контекста запроса) находятся здесь.
6. Получить `touchedPortfolios(tx)` и для каждого отсортированного портфеля вызвать `actualizePlan(tx, id)` (в `mode='cleanup'` не вызывается; `touchedPortfolios` формируется из заблокированного портфеля, аудит получает `portfolioIds`).
7. Проверить объявление события: вызов должен сделать ровно одно из `declareAudit(event)` или `declareNoAudit()`. Если не сделано ни одного или сделаны оба — ошибка до коммита (fail-closed), транзакция откатывается, молчаливой записи без события не происходит.
8. При `declareAudit` нормализовать и санитизировать событие и вызвать `audit(tx, ...)` в той же транзакции с `actorId` (`null` для системного актора), `portfolioIds`, полями объявления и `deviceId` (или текущим устройством по умолчанию). При `declareNoAudit` событие не пишется.
9. Если передан `command` — `completeSyncCommand(tx, command, result)` (для системного актора — `completeSystemCommand` в `SystemCommand`).
10. Вернуть результат и закоммитить транзакцию.

Обработка ошибок:

- `PortfolioRollback` — вернуть `error.result` без коммита; журнал не пишется, кэш команды не сохраняется и не перечитывается.
- Любая другая ошибка — если передан `command`, проверить `cachedSyncCommand(db, command)` и вернуть сохранённый результат, если команда успела зафиксироваться; иначе пробросить ошибку.

Повтор идемпотентной команды с тем же `Idempotency-Key` и тем же телом возвращает сохранённый результат без повторной мутации, актуализации плана и второго события журнала. Тот же ключ с другим телом возвращает `409`.

## HTTP-шов запроса портфеля

`apps/api/src/portfolio-request.ts` и `portfolio-request-interceptor.ts` сохраняют публичный контракт декораторов и `@Portfolio()`:

- `@PortfolioRead()` — чтение без транзакции шва записи и без события журнала;
- `@PortfolioWrite()` (`writable`, `owner`, `any`, `lifecycle`) — запись существующего портфеля через `writePortfolio`;
- `@PortfolioTransaction()` — мультипортфельная операция без одного `:portfolioId` (переводы, принятие приглашения) через `writePortfolio`;
- `@PortfolioPreview()` — новый режим для чистых предпросмотров.

Интерцептор:

1. Резолвит сессию и пользователя.
2. Для режима чтения проверяет доступ и передаёт `ReadPortfolioRequest`.
3. Для записи и транзакции формирует `SyncCommandContext` из `Idempotency-Key` (`commandFor`) и вызывает `writePortfolio` с параметрами `db`, `actorId`, `command`.
4. Внутри `mutate(tx, write)` выполняет подготовку: `lock`/`permission`, проверку архива/удаления и роли, `recordActor`, создаёт `WritePortfolioRequest`/`TransactionRequest`/`LifecyclePortfolioRequest` с `tx`, `declareAudit(event)` и `declareNoAudit()`, публикует его в `request.portfolioRequest` и вызывает `next.handle()` через `lastValueFrom`. В `finally` контекст запроса очищается.
5. Не содержит собственного `$transaction`, `beginSyncCommand`, `actualizePlan`, `audit`, `completeSyncCommand` или обработки `PortfolioRollback`.

Контексты записи получают методы объявления события:

- `WritePortfolioRequest` — обработчики обычных изменяющих маршрутов;
- `LifecyclePortfolioRequest` — жизненный цикл портфеля;
- `TransactionRequest` — мультипортфельные маршруты.

## Предпросмотры

Чистые предпросмотры переводятся на `@PortfolioPreview()` (режим `preview` в `PortfolioRequestMode`):

- тот же вход в транзакцию с блокировкой/проверкой права на запись, что и у записи;
- модуль всегда откатывает транзакцию и возвращает результат предпросмотра;
- событие журнала не пишется, `Idempotency-Key`/кэш `SyncCommand` не используется;
- `PortfolioRollback` продолжает использоваться сервисными функциями предпросмотра (досрочное погашение, стратегии долгов, кредит, перенос в календаре) как способ вернуть значение отката; модуль перехватывает его и возвращает результат без коммита.

Чистые preview-маршруты: `credit/:id/preview`, `loans/:id/preview`, `loans/:id/prepayment/preview`, `debt-strategies/preview`, `series/preview`, `scenarios/template/preview`.

Смешанные маршруты, где предпросмотр и применение находятся в одном обработчике (`credit/:id/spend`, `calendar/move`), остаются `@PortfolioWrite()`: при предпросмотре откат идёт через `PortfolioRollback` либо возвращается результат без мутации с явным `declareNoAudit()` и без события; при применении обработчик объявляет событие через `declareAudit(event)`.

## Объявление и санитизация события журнала

Событие объявляет обработчик, который знает смысл мутации, рядом с мутацией. Объявление — готовый объект `PortfolioAuditEvent` (без функций от результата); если `entityId` или `metadata` зависят от результата, обработчик вычисляет их после получения результата и объявляет событие перед возвратом.

Состав полей объявления: `category`, `action`, `entityId`, `metadata`, `targetUserId`, `deviceId`. `actorId` и `portfolioIds` добавляет модуль записи. Правила ADR 0006 и 0008 сохраняются:

- событие пишется в той же транзакции, что и мутация; ошибка мутации или актуализации откатывает и мутацию, и событие;
- повтор идемпотентной команды не пишет второе событие;
- метаданные содержат только безопасные идентификаторы и служебные значения, без сумм, названий операций, комментариев и других финансовых подробностей;
- IP и User-Agent по-прежнему сохраняются только у событий входа, безопасности и администрирования; события портфеля их не получают;
- события Telegram-бота и системной очистки пишутся без устройства; для событий веб-сессии и PWA устройство берётся из контекста аудита, если обработчик не задал `deviceId` явно.

`apps/api/src/portfolio-audit.ts` больше не разбирает URL, `Request` и тело запроса. В нём остаются только тип декларации события и нормализация метаданных (удаление пустых значений и вызов общего санитайзера). Единственный источник правил санитизации — `audit.ts` (экспортирует `scrubAuditMetadata`): запрещённые ключи (включая финансовые), ограничение глубины, длины строк и размера массивов. `audit(tx, ...)` продолжает применять санитайзер как последнюю защиту.

## События: сохранение и новые записи

Все существующие события, которые ранее выводились из `routeEvent`, переносятся в обработчики без изменения `category`, `action`, `entityId` и метаданных. В частности, сохраняются:

- `calendar.<action>` / `calendar.move` / `calendar.move.undo`;
- `envelope.create` / `envelope.update` / `envelope.remove` (выбор по существующей записи);
- `operation.*`, `template.*`, `series.*`, `credit.reconcile`, `credit.save`, `account.*`, `type.*`;
- `portfolio.settings`, `category.create/update/archive/restore`, `goal.*`, `scenario.*`, `snapshot.*`;
- `sharing.*`, `transfer.*`, `operations.import`, `loan.plan`.

Ранее не журналируемые мутации получают явные события:

| Источник | Условие | `category` | `action` | `entityId` | `metadata` |
| --- | --- | --- | --- | --- | --- |
| `POST /api/portfolios/:portfolioId/credit/:id/spend` | только фактическое применение (`confirm: true`) | `credit` | `credit.spend` | `id` | `{ operationId: result.id }` |
| `POST /api/portfolios/:portfolioId/loans/:id/prepayment/apply` | применение | `portfolio` | `loan.prepayment` | `id` (счёт займа) | — |
| `POST /api/portfolios/:portfolioId/debt-strategies/apply` | применение | `portfolio` | `loan.debtStrategy` | `portfolioId` | — |
| `POST /api/portfolios/:id/lifecycle` | `RESTORE`/`ARCHIVE`/`TRASH`/`PURGE` | `portfolio` | `portfolio.restore` / `portfolio.archive` / `portfolio.trash` / `portfolio.purge` | `portfolioId` | `{ action }` |
| `POST /api/internal/telegram/action` (`CONFIRM`) | успешная мутация | `operations` | `operation.confirm` | `operationId` | — (событие без устройства) |

У маршрута `:id/lifecycle` исправляется несовпадение пути: событие объявляется в обработчике и больше не зависит от шаблона Express-пути.

## Другие вызывающие стороны

- **Telegram (`telegram-internal.ts`)**: подтверждение операции выполняет мутацию через `writePortfolio`; при успешном подтверждении объявляет `operation.confirm`, при раннем возврате без мутации (`операция не найдена/отменена/уже выполнена/нельзя подтвердить`) — `declareNoAudit()`. Событие пишется без устройства.
- **`danger.ts`**: сброс данных и удаление аккаунта выполняют мутацию через `writePortfolio`, объявляют `account.reset` / `account.delete` с `targetUserId` и `metadata: { transfers }`; удаление аккаунта задаёт `deviceId: null`, так как устройства удаляются вместе с аккаунтом.
- **Таймер очистки корзины (`lifecycle.ts`)**: удаление просроченных портфелей и операций идёт через `writePortfolio` с `declareNoAudit()` — это системная уборка, событие удаления уже записано при действии `PURGE`. Шов остаётся единственным местом, открывающим транзакцию записи существующего портфеля.
- **Чтения и администрирование**: `@PortfolioRead()`, проекции, пользовательские агрегаты, `admin`, `auth`, `security`, `devices`, `passkeys` сохраняют собственные транзакции и прямые вызовы `audit`, если не записывают данные портфеля.

## Проверки целевой архитектуры

Интеграционные проверки модуля записи на локальном PostgreSQL (отдельный сценарий рядом с существующими `apps/api/test/integration/*.ts`):

- повтор с тем же `Idempotency-Key` и телом возвращает сохранённый результат без повторной мутации, актуализации плана и второго события журнала;
- тот же ключ с другим телом возвращает `409`;
- `PortfolioRollback` возвращает результат предпросмотра, откатывает изменения, не пишет событие и не кэширует команду;
- ошибка `actualizePlan` откатывает мутацию и событие;
- событие пишется в той же транзакции, содержит только безопасные метаданные, проходит нормализацию/санитизацию и привязку к устройству;
- отсутствие объявления (`declareAudit`/`declareNoAudit`) приводит к ошибке и откату, а не к молчаливой записи;
- `@PortfolioPreview()` не коммитит изменения, не пишет событие и не использует кэш идемпотентности;
- события новых маршрутов (`credit.spend`, `loan.prepayment`, `loan.debtStrategy`, `portfolio.*` жизненного цикла, Telegram `operation.confirm`) присутствуют в журнале;
- переименование маршрута не меняет объявленные `category`, `action`, `entityId` и метаданные — в `portfolio-audit.ts` нет разбора URL.

Дополнительно проверяется инвентаризация маршрутов: каждый изменяющий обработчик идёт через `@PortfolioWrite()`/`@PortfolioTransaction()` и объявляет событие либо явно отказывается от него, а предпросмотры используют `@PortfolioPreview()`. Существующие профильные сценарии `sync.ts`, `plan.ts`, `danger.ts`, `telegram-actions.ts`, `admin.ts`, `devices.ts`, `audit-time.test.ts` должны проходить без изменения пользовательских контрактов.

## Разбиение работ

- **#346 (01)** — вынести `portfolio-write.ts` с единым объектом параметров, перевести на него `PortfolioRequestInterceptor`, Telegram, `danger` и таймер очистки корзины, удалить `writePortfolios`/перегрузки/`isWriteAudit`; добавить интеграционные проверки протокола записи.
- **#347 (02)** — ввести полный тип объявления события и `declareAudit`/`declareNoAudit` в контексте записи, перевести все изменяющие обработчики на объявление рядом с мутацией, удалить `routeEvent` и разбор URL из `portfolio-audit.ts`, объединить санитизацию, ввести `@PortfolioPreview()` для чистых предпросмотров и закрыть пропущенные события.
