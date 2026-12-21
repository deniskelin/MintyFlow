# Скиллы и зависимости

Репозиторий не хранит скиллы агентов: `AGENTS.md` и `docs/agents/*.md` задают только общие правила работы с проектом. Engineering skills подключаются из окружения харнесса (Codex, Claude, OpenCode и другие). Этот файл фиксирует, какие скиллы подразумевает документация, от чего они зависят и что проверено в окружении.

## Зависимости

| Скилл | Зависимости и связи | Зачем используется в MintyFlow |
|---|---|---|
| `setup-matt-pocock-skills` | Настраивает `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md` | Первичная настройка трекера, меток и доменных документов. Уже выполнен; повторный запуск не требуется, пока эти правила не меняются |
| `domain-modeling` | Читает и обновляет `GLOSSARY.md` и `docs/adr/`; форматы `GLOSSARY-FORMAT.md` и `ADR-FORMAT.md` входят в сам скилл. Вызывается из `grill-with-docs`, `grilling`-сценариев, `triage`, `wayfinder`, `improve-codebase-architecture` | Терминология в [domain.md](domain.md), новые термины и ADR |
| `grilling` | Самостоятельных файловых зависимостей нет | Уточнение требований и решений |
| `grill-with-docs` | Вызывает `grilling` и `domain-modeling` | Интервью с записью решений в `GLOSSARY.md` и ADR |
| `tdd` | Опирается на `codebase-design` и `code-review`; читает `GLOSSARY.md` и ADR | Обязателен для `packages/core` по [правилам разработки](../development.md#финансовая-модель) |
| `codebase-design` | Словарь глубоких модулей; используется `tdd` и `improve-codebase-architecture` | Проектирование интерфейсов и границ модулей |
| `code-review` | Использует настройки трекера из `issue-tracker.md`; находит спецификацию по ссылкам в коммитах | Ревью изменений по стандартам репозитория и исходной задаче |
| `diagnosing-bugs` | Читает `GLOSSARY.md` и ADR; требует команду, воспроизводящую сбой | Разбор сложных ошибок и регрессий, см. [диагностику](diagnostics.md) |
| `retro` | Зависит от `writing-for-agents`: первым шагом вызывает его через Skill tool | Ретроспектива сессии и улучшение среды агента |
| `ask-matt` | Маршрутизатор по набору; ссылается на `writing-for-agents` и другие скиллы набора | Выбор подходящего скилла или процесса |
| `writing-for-agents` | Внешний скилл из набора [mattpocock/skills](https://github.com/mattpocock/skills), каталог `skills/productivity/writing-for-agents`. В репозитории не хранится | Стиль руководств для агентов: `AGENTS.md`, `docs/agents/*.md`, описания скиллов |
| `graphify` | Необязательный глобальный скилл пользователя (в `CLAUDE.md`); требует установленный Python-пакет graphify и создаёт `graphify-out/` | Вопросы по устройству кодовой базы, если скилл установлен. Документация репозитория на него не опирается; каталога `graphify-out/` в репозитории нет |
| `pr` | Опирается на настройки трекера; для GitHub использует `gh` | Описание Pull Request; заголовок проверяется в CI |

## Проверка окружения

Проверено 19.12.2026:

- В репозитории нет каталогов со скиллами (`.claude/skills`, `.codex/skills`, `.opencode/skills`, `.agents/skills`) и файлов скиллов.
- Общий каталог скиллов — `~/.codex/skills`. В нём установлены `ask-matt`, `code-review`, `codebase-design`, `diagnosing-bugs`, `domain-modeling`, `grilling`, `grill-with-docs`, `implement`, `implement-spec`, `improve-codebase-architecture`, `pr`, `prototype`, `research`, `retro`, `setup-matt-pocock-skills`, `tdd`, `to-spec`, `to-tickets`, `triage`, `wayfinder`, `wizard`, `writing-for-agents` и другие скиллы набора.
- `writing-for-agents` установлен в `~/.codex/skills/writing-for-agents` из `mattpocock/skills` (commit `6634aff`, файлы `SKILL.md`, `SKILL-MECHANICS.md`, `agents/openai.yaml`) и не копируется в репозиторий.
- В `~/.config/opencode/opencode.json` тот же каталог подключён как `"skills": ["~/.codex/skills"]`; команда `/retro` вызывает скилл `retro`. В скилле `retro` снят флаг `disable-model-invocation`, иначе OpenCode скрывает его от Skill tool и шаг вызова `writing-for-agents` невозможен.
- Скиллы с `disable-model-invocation: true` (`grill-with-docs`, `to-tickets`, `triage`, `wayfinder`, `to-spec` и другие) недоступны через Skill tool, поэтому обёртки слэш-команд в `~/.config/opencode/commands/` должны читать `~/.codex/skills/<id>/SKILL.md` через инструмент чтения и сразу выполнять инструкцию, а не вызывать Skill tool по id скрытого скилла. Иначе команда завершается без применения скилла.
- В `~/.claude/skills` установлен только `graphify`; правил `docs/agents/*.md` он не заменяет.

## Требование для `writing-for-agents`

`writing-for-agents` нужен для `retro` и как справочник по стилю при изменении `AGENTS.md`, `docs/agents/*.md` и описаний скиллов. Его текст не копируется в репозиторий: установите скилл из источника набора Matt Pocock skills в каталог скиллов вашего харнесса (`~/.codex/skills/writing-for-agents` для общей конфигурации с OpenCode).

Если скилл не установлен в новом окружении:

- не запускайте `retro` в расчёте на его первый шаг — вызовите `writing-for-agents` не получится, и шаг придётся пропустить с явной оговоркой;
- при правке руководств для агентов следуйте уже зафиксированным в репозитории правилам: `AGENTS.md` остаётся краткой навигацией, подробности живут в документах, на которые он ссылается, а проверяемые команды и факты важнее пересказа.

Добавление самого скилла или его копии в репозиторий в задачу не входит.
