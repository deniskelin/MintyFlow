# Оркестрация агентов в Orca

Применяйте при `ORCA_CLI_COMMAND`, `ORCA_TERMINAL_HANDLE` или явном запросе Orca. Дочерние сессии запускайте через Orca orchestration, чтобы координатор видел статус, `dispatch_id` и `worker_done`.

## Выберите режим

- **Исследование без изменений.** Короткий поиск выполните в текущей копии. Отдельное исследование запускайте как дочернюю сессию с запретом правок в спецификации.
- **Независимые изменения.** Выделите каждому исполнителю собственную Orca-managed worktree и область файлов. Укажите цель, ограничения, проверки, базовый SHA и ожидаемый результат в спецификации.
- **Общие файлы.** До запуска сопоставьте модули и закрепите владельца общих файлов: схема и миграции (`apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/`), маршруты, модели и baseline контрактов (`packages/contracts`), `portfolio-client.ts` и `offline-*`, словари интерфейса, `docs/features/interface.md`, а также общие скрипты `infrastructure/checks`. Миграции создавайте только через `mise run migration -- <имя>` и проверяйте `pnpm check:migrations`; не допускайте одновременного добавления миграций разными воркерами без согласованного порядка. Объедините правки или ведите волнами, начиная с общей основы. Согласуйте интеграционную ветку и порядок слияния до зависимых задач.

## Запуск из PowerShell

Выберите CLI и прочитайте его актуальную инструкцию. По списку определите доступный идентификатор исполнителя и соответствующий ему харнесс.

```powershell
$orca = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } else { 'orca' }
& $orca skills get orchestration
& $orca agent list --json
```

Из корня главной Git-копии Orca в MintyFlow выполните команду ниже. Выберите `$agentId` по доступным исполнителям, `$branch` по харнессу (например, `codex/calendar-tests` или `feature/calendar-tests` для неизвестного), `$specPath` — путь к непустой спецификации. При необходимости зафиксируйте нужные изменения родителя. В дочерней копии будут только коммиты.

```powershell
mise run orca-child -- --branch $branch --agent $agentId --spec-file $specPath --dry-run
mise run orca-child -- --branch $branch --agent $agentId --spec-file $specPath
```

По явному запросу добавьте `--model <id>` и `--effort <уровень>`. Для иерархии задач передайте `--parent <task_id>`, если координатор ведёт родительскую задачу. Это отдельная связь от родителя рабочей копии. Команда сохраняет контекст вызывающей сессии Orca.

Для каждого запуска команда читает `worktree show --worktree active`, закрепляет ID родителя через `--parent-worktree` и его SHA через `--base-branch`, проверяет родителя, репозиторий, ветку и HEAD, устанавливает зависимости в дочерней копии через `pnpm install --frozen-lockfile --ignore-scripts`, затем вызывает `orchestration worker-start --environment local` с точным ID ребёнка. Все исполнители одной волны стартуют из главной сессии. Вложенный запуск из дочерней копии отклоняется. При сбое проверьте `worktree list` и `orchestration worker-list` перед дальнейшими действиями. Следуйте указаниям CLI по восстановлению, не создавайте дубликаты.

После запуска независимой волны (ориентир до четырёх воркеров) завершите ход и дождитесь уведомлений Orca. Для уточнений используйте `orchestration send --to dispatch:<dispatch_id>`, для чтения — `orchestration worker-read --dispatch <dispatch_id>` и `orchestration worker-list`. Управляйте воркерами через CLI, исключите ввод в их терминалы и опрос скриптами.

## Приёмка и очистка

1. После каждого уточнения дождитесь нового `worker_done`. Для интеграции воркер сообщает точный `git rev-parse HEAD`, результаты проверок и пустой `git status --short`. Если HEAD не указан или `git -C <worktree> status --short` показывает изменения, верните воркеру требование зафиксировать работу и не принимайте её до нового `worker_done` с чистым статусом. До публикации PR проверьте, что коммиты отправлены в нужную ветку.
2. Сверьте `git rev-parse <ветка>` и `git log <base>..<branch>` с последним отчётом. При расхождении запросите новый отчёт до интеграции и очистки.
3. Для порученного слияния следуйте [процедуре merge и очистки](../ops/p0-worktrees.md#безопасный-merge-любого-pr). При остатках каталога сверьте `git worktree list --porcelain` и разберите файлы вручную. [Диагностика Windows](diagnostics.md#windows-git-и-worktree).
4. Завершившихся retained-воркеров освободите при необходимости через `orchestration worker-release --dispatch <dispatch_id>`. Сверьте `git worktree list` и `orchestration worker-list --environment local`.
