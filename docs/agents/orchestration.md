# Оркестрация агентов в Orca

Применяйте при `ORCA_CLI_COMMAND`, `ORCA_TERMINAL_HANDLE` или явном запросе Orca. Дочерние сессии запускайте через Orca orchestration, чтобы координатор видел статус, `dispatch_id` и `worker_done`.

## Выберите режим

- **Исследование без изменений.** Короткий поиск выполните в текущей копии. Для порученного Orca-исследования допустим `--worktree current` с явным запретом правок и команд, создающих файлы.
- **Независимые изменения.** Выделите каждому исполнителю собственную Orca-managed worktree и область файлов. Укажите цель, ограничения, проверки, базовый SHA и ожидаемый результат в спецификации.
- **Общие файлы.** До запуска сопоставьте модули, например `portfolio-client.ts`, `offline-*` и маршруты контрактов. Закрепите владельца общих файлов. Объедините правки или ведите волнами, начиная с общей основы. Согласуйте интеграционную ветку и порядок слияния до зависимых задач.

## Запуск из PowerShell

Выберите CLI и прочитайте его актуальную инструкцию. По списку определите доступный идентификатор исполнителя и соответствующий ему харнесс.

```powershell
$orca = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } else { 'orca' }
& $orca skills get orchestration
& $orca agent list --json
```

Подставьте идентификатор репозитория Orca в `$repoId`, идентификатор агента в `$agentId`, префикс его харнесса без слеша в `$harness`, короткое имя в `$task` и путь к спецификации в `$specPath`. Модель указывайте только по явному запросу. Для новой копии выполните первый блок и проверьте результат создания. Для уже назначенной отдельной копии этой задачи сразу используйте её фактическую ветку во втором блоке.

```powershell
git fetch origin main
if ($LASTEXITCODE) { throw 'Не удалось обновить origin/main' }
$branch = "$harness/$task"
& $orca worktree create `
  --environment local --repo "id:$repoId" --name $task `
  --branch $branch --base-branch origin/main --no-parent --setup skip --json
if ($LASTEXITCODE) { throw 'Не удалось создать worktree' }
```

```powershell
& $orca orchestration worker-start `
  --environment local --worktree "branch:$branch" `
  --agent $agentId --spec-file $specPath
```

Селектор `branch:` требует зарегистрированной Orca-managed копии. Явное создание позволяет указать префикс ветки. После запуска независимой волны (ориентир до четырёх воркеров) завершите ход и дождитесь уведомлений Orca. Для уточнений используйте `orchestration send --to dispatch:<dispatch_id>`, для чтения — `orchestration worker-read --dispatch <dispatch_id>` и `orchestration worker-list`. Управляйте воркерами через CLI, исключите ввод в их терминалы и опрос скриптами.

## Приёмка и очистка

1. После каждого уточнения дождитесь нового `worker_done`. Для интеграции воркер сообщает точный `git rev-parse HEAD`, результаты проверок и пустой `git status --short`. До публикации PR проверьте, что коммиты отправлены в нужную ветку.
2. Сверьте `git rev-parse <ветка>` и `git log <base>..<branch>` с последним отчётом. При расхождении запросите новый отчёт до интеграции и очистки.
3. Для порученного слияния следуйте [процедуре merge и очистки](../ops/p0-worktrees.md#безопасный-merge-любого-pr). При остатках каталога сверьте `git worktree list --porcelain` и разберите файлы вручную. [Диагностика Windows](diagnostics.md#windows-git-и-worktree).
4. Завершившихся retained-воркеров освободите при необходимости через `orchestration worker-release --dispatch <dispatch_id>`. Сверьте `git worktree list` и `orchestration worker-list --environment local`.
