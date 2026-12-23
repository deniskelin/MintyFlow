import { existsSync, globSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: { from: { type: 'string' }, to: { type: 'string' }, json: { type: 'boolean' } },
});
function localDay(value) {
  const d = new Date(value);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
    '-',
  );
}
function date(value) {
  const d = new Date(value + 'T00:00:00');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || localDay(d) !== value) throw new Error('Ожидается дата ГГГГ-ММ-ДД');
  return d;
}
const end = date(values.to ?? localDay(Date.now()));
const weekStart = new Date(end);
weekStart.setDate(end.getDate() - 6);
const start = values.from ? date(values.from) : weekStart;
if (start > end) throw new Error('--from позже --to');
const report = {
  from: localDay(start),
  to: localDay(end),
  agents: {},
  models: {},
  sessions: {},
  tools: {},
  warnings: [],
};
end.setDate(end.getDate() + 1);
const matches = (path) => path?.toLowerCase().split(/[\\/]/).includes('mintyflow');
function add(agent, id, model, usage) {
  for (const [group, key] of [
    [report.agents, agent],
    [report.sessions, agent + '/' + id],
    [report.models, agent + '/' + (model ?? '?')],
  ]) {
    const row = (group[key] ??= { input: 0, cached: 0, output: 0, reasoning: 0 });
    for (const k of Object.keys(row)) row[k] += usage[k] ?? 0;
  }
}
function tool(agent, name, count = 1) {
  const key = agent + '/' + name;
  report.tools[key] = (report.tools[key] ?? 0) + count;
}
async function codexFile(path) {
  const stream = createReadStream(path);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let id,
    model,
    previous = {};
  try {
    for await (const line of lines) {
      if (!line) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        report.warnings.push('Codex — пропущена повреждённая строка');
        continue;
      }
      const { payload: p, type, timestamp } = event;
      if (type === 'session_meta') {
        if (!matches(p.cwd)) return;
        id = p.id ?? p.session_id;
      }
      if (!id) continue;
      if (type === 'turn_context') model = p.model;
      const time = Date.parse(timestamp);
      const inside = time >= start && time < end;
      if (inside && type === 'response_item' && ['function_call', 'custom_tool_call'].includes(p.type))
        tool('Codex', p.name);
      if (type !== 'event_msg' || p.type !== 'token_count') continue;
      const total = p.info?.total_token_usage;
      if (!total) continue;
      if ((total.total_tokens ?? total.input_tokens) < (previous.total_tokens ?? previous.input_tokens))
        previous = {};
      const delta = (k) => (total[k] ?? 0) - (previous[k] ?? 0);
      const cached = delta('cached_input_tokens');
      const usage = {
        input: delta('input_tokens') - cached,
        cached,
        output: delta('output_tokens'),
        reasoning: delta('reasoning_output_tokens'),
      };
      previous = total;
      if (inside && Object.values(usage).some(Boolean)) add('Codex', id, model, usage);
    }
  } finally {
    stream.destroy();
  }
}
const sessions = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'sessions');
if (existsSync(sessions)) {
  for (const path of globSync('**/rollout-*.jsonl', { cwd: sessions })) {
    const file = join(sessions, path);
    await codexFile(file);
  }
} else report.warnings.push('Нет журналов Codex');

async function openCode(path) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const messages = db.prepare(
      "SELECT data FROM session_message WHERE session_id=? AND type='assistant' AND time_created>=? AND time_created<?",
    );
    const calls = db.prepare(
      "SELECT json_extract(data,'$.name') AS name, count(*) AS n FROM session_part WHERE session_id=? AND type='tool' AND time_created>=? AND time_created<? GROUP BY name",
    );
    for (const { id, directory } of db.prepare('SELECT id,directory FROM session_v2').all()) {
      if (!matches(directory)) continue;
      const params = [id, +start, +end];
      for (const row of messages.iterate(...params)) {
        const { tokens, model } = JSON.parse(row.data);
        if (tokens) add('OpenCode', id, model?.id, { ...tokens, cached: tokens.cache?.read });
      }
      for (const { name, n } of calls.iterate(...params)) tool('OpenCode', name, n);
    }
  } finally {
    db.close();
  }
}
const dbPath =
  process.env.OPENCODE_DB ??
  join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share'), 'opencode/opencode.db');
if (existsSync(dbPath)) {
  try {
    await openCode(dbPath);
  } catch (error) {
    report.warnings.push('OpenCode — ' + error.message);
    process.exitCode = 1;
  }
} else report.warnings.push('Нет базы OpenCode');

function table(title, rows, limit) {
  const sorted = Object.entries(rows).sort((a, b) => b[1].input - a[1].input);
  if (!sorted.length) return;
  console.log('\n' + title);
  console.table(Object.fromEntries(sorted.slice(0, limit)));
}
if (values.json) console.log(JSON.stringify(report));
else {
  console.log(
    'MintyFlow · ' + report.from + ' — ' + report.to + ' · сессий ' + Object.keys(report.sessions).length,
  );
  table('Агенты', report.agents);
  table('Модели', report.models);
  table('До 10 сессий по входу вне кеша', report.sessions, 10);
  console.log('\nИнструменты · до 10 по числу вызовов');
  for (const [name, count] of Object.entries(report.tools)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10))
    console.log(name, count);
  for (const warning of new Set(report.warnings)) console.error(warning);
}
