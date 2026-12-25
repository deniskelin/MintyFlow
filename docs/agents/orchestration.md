# Оркестрация агентов в Orca

Правило действует для сессий, запущенных под управлением Orca (в окружении есть `ORCA_CLI_COMMAND` / `ORCA_TERMINAL_HANDLE`), и для задач, где пользователь явно просит параллельных воркеров или дочерние сессии Orca.

## Главное правило

Если нужны параллельные рабочие агенты/воркеры в Orca, запускайте их через штатную Orca orchestration, а **не** через встроенный инструмент харнесса (`subagent` / внутренние сессии OpenCode).

Встроенный `subagent` создаёт внутренние дочерние сессии харнесса: Orca о них не знает, поэтому в UI они не являются дочерними, не имеют статуса, `dispatch_id`, Task/Item и уведомлений `worker_done` — выглядят серыми и без состояния. Такие сессии не стоит использовать для параллельной работы, которую пользователь ожидает видеть и контролировать в Orca.

## Как запускать

1. Выберите исполняемый файл Orca CLI:
   - использовать значение `ORCA_CLI_COMMAND`, если переменная задана;
   - иначе `orca` (на Windows — `orca.exe` из установленного Orca).
2. Загрузите актуальный гайд именно этого бинарника:

```powershell
& $env:ORCA_CLI_COMMAND skills get orchestration
```

3. Определите id агента, который реально доступен в этом Orca (не угадывайте его по имени CLI):

```powershell
& $env:ORCA_CLI_COMMAND agent list --json
```

В этом окружении рабочий id — `opencode2`; `--agent opencode` может вернуть `agent_unconfigured`, если такой launcher отключён. Если запускаете воркера того же агента, что и текущая сессия, берите его id из списка/текущей сессии.

4. Запускайте воркеров через `orchestration worker-start` с `--environment local` для локальной машины:

```powershell
& $env:ORCA_CLI_COMMAND orchestration worker-start `
  --environment local `
  --worktree current `
  --agent opencode2 `
  --spec "Самостоятельное описание задачи: цель, что менять, ограничения, критерии готовности и проверки"
```

Для отдельной worktree используйте `--worktree new-child --name <короткое-имя>` (вложенная worktree), `--worktree branch:<ветка>` (уже созданная Orca-managed worktree) или `--worktree new-top-level` / существующий селектор по правилам Orca. `--model` — только если модель названа явно.

5. Независимые задачи можно запускать пачкой (ориентир — до 4 одновременно). После запуска завершите ход: Orca сама разбудит координатора сообщениями `worker_done`, `question`, `escalation`.

### Планирование волны для пересекающихся задач

Перед веерным запуском сверьте предполагаемые файлы задач. Если задачи меняют одни и те же модули (например, `portfolio-client.ts`, `offline-*`, `packages/contracts/src/routes.ts`), не запускайте их отдельными параллельными воркерами: объедините в одну спецификацию или ведите волнами от базового рефакторинга к зависимым. Если параллельный запуск всё же нужен, заранее зафиксируйте интеграционную ветку и порядок merge, а конфликтные файлы сводите в одном месте.

6. Управление и чтение результата — только через Orca:
   - отправить сообщение/уточнение: `orchestration send --to dispatch:<dispatch_id> ...`;
   - прочитать вывод: `orchestration worker-read --dispatch <dispatch_id>`;
   - статус: `orchestration worker-list`;
   - не управляйте воркером через его терминал и не опрашивайте его скриптами.

### Worktree с обязательным префиксом ветки

`--worktree new-top-level` не поддерживает `--branch`, а в этом репозитории ветка должна начинаться с префикса харнесса (`opencode/<task>`). Для такого случая используйте санкционированный двухшаговый рецепт: сначала создайте Orca-managed worktree с нужной веткой и базой, затем передайте `worker-start` селектор `branch:`.

```powershell
& $env:ORCA_CLI_COMMAND worktree create `
  --environment local `
  --repo id:<id> `
  --name <task> `
  --branch opencode/<task> `
  --base-branch origin/main `
  --no-parent `
  --setup skip `
  --json

& $env:ORCA_CLI_COMMAND orchestration worker-start `
  --environment local `
  --worktree branch:opencode/<task> `
  --agent opencode2 `
  --spec-file <path>
```

`<id>` — идентификатор репозитория Orca, `<path>` — путь к файлу спецификации задачи. `branch:` выбирает уже созданную Orca-managed worktree, поэтому не создавайте checkout вручную и не обходите правило префикса через `new-top-level`. Очистка после merge — штатная: `& $env:ORCA_CLI_COMMAND worktree rm --worktree path:"<путь>"` (ветку удаляйте compare-and-delete по проверенному SHA, как описано ниже).

## Когда встроенный subagent всё же допустим

Встроенный subagent/поиск по коду самого харнесса допустим для обычных read-only исследований и поиска в текущем workspace, если пользователь **не** просит Orca-воркеров и работа не должна отображаться в Orca как дочерняя. Для параллельной реализации кода, отдельных worktree и задач, которые пользователь хочет видеть в Orca как дочерние, — только `orca orchestration worker-start`.

## Протокол handoff и завершение работы

- После отправки follow-up сообщения воркеру (уточнение, исправление, повторная проверка) его ветка **не считается готовой к merge** до нового сообщения `worker_done`. Не сливайте и не очищайте ветку по предыдущему отчёту.
- В `worker_done` воркер обязан указать точный `HEAD SHA` ветки (`git rev-parse HEAD`) и подтвердить, что `git status --short` пуст. Незакоммиченные изменения или незапушенные коммиты означают, что результат не готов.
- Координатор перед интеграцией/merge сверяет `git rev-parse <ветка>` с `HEAD SHA` из последнего `worker_done` и проверяет `git log <base>..<branch>` на неожиданные или поздние коммиты после отчёта. При расхождении запросите новый `worker_done` и не сливайте вслепую.
- Для merge используйте `mise run merge-pr -- <PR>` из основной копии или другой worktree, **не из worktree с веткой этого PR** (авторитетные правила — в [p0-worktrees.md](../ops/p0-worktrees.md#безопасный-merge-любого-pr)). Обёртка получает PR через `gh api`, проверяет, что это PR в `main` того же репозитория, отказывается сливать из worktree с веткой PR, вызывает `gh pr merge ... --squash --match-head-commit <sha>` без `--delete-branch`, повторно подтверждает merge и печатает следующие шаги очистки. **Не запускайте `gh pr merge --delete-branch` изнутри удаляемой worktree:** Git/gh может удалить `.git`-связку активной worktree, оставить каталог с файлами и сломать последующие команды в нём.
- Worktree и ветку удаляйте отдельно после подтверждённого merge. Управляемую worktree из основной копии очищайте через `mise run worktree-cleanup -- <PR> --dry-run`, затем `mise run worktree-cleanup -- <PR> --apply` (подробности — в [p0-worktrees.md](../ops/p0-worktrees.md)). Внешние/Orca worktree удаляйте штатно: `orca worktree rm --worktree path:"<путь>"` или через интерфейс Orca, либо `git worktree remove <путь>` из основной копии; локальную ветку после удаления worktree удаляйте compare-and-delete по проверенному SHA из `merge-pr`: `git -C "<mainPath>" update-ref -d "refs/heads/<ветка>" <sha>`. Не удаляйте каталог рекурсивно по одному лишь чистому `git status`: при `Directory not empty` или другой ошибке остановитесь, проверьте `git worktree list --porcelain` и разберите остатки вручную; `git worktree prune` допустим только для отсутствующих на диске каталогов.
- Если дочерние ветки влиты squash-коммитом через общую интеграционную ветку, их SHA не попадают в историю `main` как предки. Удаляйте их worktree через `orca worktree rm` или `git worktree remove`, а локальные ветки — compare-and-delete по SHA из последнего `worker_done`; `cleanup-merged-worktrees` такие ветки не увидит.
- Завершившиеся retained-воркеры при необходимости освобождайте через `orchestration worker-release --dispatch <dispatch_id>` и проверяйте `orchestration worker-list --environment local`.

Подробности по Windows/worktree — в [диагностике](diagnostics.md#windows-git-и-worktree).

## Чек-лист

- [ ] Задача реально требует отдельного воркера/параллельной реализации, а не короткого read-only поиска.
- [ ] Сессия запущена в Orca / пользователь просит Orca-воркеров.
- [ ] Загружен `skills get orchestration` из актуального Orca CLI.
- [ ] Id агента взят из `orca agent list --json` / текущей сессии (в этом окружении `opencode2`), а не угадан.
- [ ] Воркер запущен через `worker-start --environment local` с корректным `--worktree` и `--agent`.
- [ ] Не использован встроенный `subagent` для Orca-видимых дочерних сессий.
- [ ] После запуска ход завершён; результаты приходят через Orca-уведомления.
- [ ] После follow-up сообщения новый результат не считается готовым до нового `worker_done`.
- [ ] В последнем `worker_done` есть точный `HEAD SHA` и подтверждение чистого `git status`.
- [ ] Перед merge сверены `git rev-parse` ветки и `git log <base>..<branch>` с последним отчётом.
- [ ] Merge выполнен через `mise run merge-pr -- <PR>` не из worktree PR-ветки.
- [ ] После завершения worktree/ветки/воркеры безопасно убраны, `git worktree list` и `worker-list` проверены.
