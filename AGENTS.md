## Agent skills

### Отдельные рабочие копии

Каждая отдельная фича или задача выполняется в собственной git worktree с отдельной веткой `<харнесс>/<название-задачи>`, созданной от актуального `main`. Префикс соответствует харнессу или агенту, который ведёт работу: например, `opencode/`, `codex/` или `claude/`. Если харнесс не определён, используйте `feature/`. Существующие ветки `codex/*` сохраняют своё имя. Несколько агентов могут работать параллельно, не затрагивая основную рабочую копию и worktree друг друга. Не вносите изменения в чужую worktree и не переключайте ветки в основной копии репозитория.

Размещайте worktree в `.worktrees/<название-задачи>` (каталог игнорируется Git) или вне репозитория, например в соседнем каталоге. После слияния Pull Request удалите временную worktree и ветку.

### Development workflow

Follow `docs/development.md` for branching, testing, language conventions and review. Use `docs/roadmap.md` for release milestones.

### Issue tracker

Issues and specs are tracked in GitHub Issues.
See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five standard Matt Pocock triage labels.
See `docs/agents/triage-labels.md`.

### Domain docs

Single-context repository with a root glossary and ADRs.
See `docs/agents/domain.md`.
