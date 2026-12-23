import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tokens-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'opencode.db');
  function report() {
    const r = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'token-report.mjs'), '--from', '2026-12-20', '--to', '2026-12-20', '--json'],
      { encoding: 'utf8', env: { ...process.env, CODEX_HOME: dir, OPENCODE_DB: db } },
    );
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
  mkdirSync(join(dir, 'sessions'));
  return { dir: join(dir, 'sessions'), db, report };
}
test('Codex counts only new usage inside local dates, ignoring repeated totals and other projects', (t) => {
  const { dir, report } = setup(t);
  const event = (day, payload, type = 'event_msg') =>
    JSON.stringify({ timestamp: new Date(2026, 11, day, 12).toISOString(), type, payload });
  const usage = (day, n) =>
    event(day, {
      type: 'token_count',
      info: {
        total_token_usage: {
          input_tokens: n,
          cached_input_tokens: n / 2,
          output_tokens: n / 10,
          reasoning_output_tokens: n / 20,
        },
      },
    });
  for (const cwd of ['C:/worktrees/MintyFlow/a', 'C:/worktrees/MintyFlowOther/b']) {
    writeFileSync(
      join(dir, 'rollout-' + cwd.at(-1) + '.jsonl'),
      [
        event(19, { cwd, id: cwd.at(-1) }, 'session_meta'),
        event(20, { model: 'm' }, 'turn_context'),
        usage(19, 100),
        usage(20, 140),
        usage(20, 140),
        event(20, { type: 'function_call', name: 'read' }, 'response_item'),
        usage(21, 200),
      ].join('\n'),
    );
  }
  const r = report();
  assert.deepEqual(r.agents.Codex, { input: 20, cached: 20, output: 4, reasoning: 2 });
  assert.equal(r.models['Codex/m'].input, 20);
  assert.equal(r.tools['Codex/read'], 1);
  assert.equal(Object.keys(r.sessions).length, 1);
});

test('OpenCode counts per-message usage and tool calls for MintyFlow only', (t) => {
  const { db, report } = setup(t);
  const conn = new DatabaseSync(db);
  conn.exec(
    "CREATE TABLE session_v2(id,directory); CREATE TABLE session_message(session_id,type,time_created,data); CREATE TABLE session_part(session_id,type,time_created,data); INSERT INTO session_v2 VALUES ('s','/repo/MintyFlow'),('z','/repo/Other')",
  );
  for (const [id, day] of [
    ['s', 19],
    ['s', 20],
    ['z', 20],
  ]) {
    const time = new Date(2026, 11, day, 13).getTime();
    conn.prepare("INSERT INTO session_message VALUES (?,'assistant',?,?)").run(
      id,
      time,
      JSON.stringify({
        model: { id: 'flash' },
        tokens: { input: 7, cache: { read: 80 }, output: 6, reasoning: 4 },
      }),
    );
    conn.prepare("INSERT INTO session_part VALUES (?,'tool',?,?)").run(id, time, JSON.stringify({ name: 'shell' }));
  }
  conn.close();
  const r = report();
  assert.deepEqual(r.agents.OpenCode, { input: 7, cached: 80, output: 6, reasoning: 4 });
  assert.equal(r.sessions['OpenCode/s'].input, 7);
  assert.equal(r.tools['OpenCode/shell'], 1);
});
