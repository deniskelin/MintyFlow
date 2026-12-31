import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dependencyStatus, instructions, inspectSkills } from './agent-doctor.mjs';

test('reports missing node_modules with the exact install command', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'doctor-deps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.match(dependencyStatus(root), /pnpm install --frozen-lockfile --ignore-scripts/);
  mkdirSync(join(root, 'node_modules'));
  assert.equal(dependencyStatus(root), 'установлены');
});

test('distinguishes restricted skill discovery from missing files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'doctor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['retro', 'tdd', 'triage']) {
    mkdirSync(join(root, name, 'agents'), { recursive: true });
    writeFileSync(
      join(root, name, 'SKILL.md'),
      name === 'triage' ? '---\ndisable-model-invocation: true\n---' : '---\nname: test\n---',
    );
  }
  writeFileSync(join(root, 'retro', 'agents', 'openai.yaml'), 'policy:\n  allow_implicit_invocation: false');
  const statuses = Object.fromEntries(inspectSkills([root]).map(({ name, status }) => [name, status]));
  assert.equal(statuses.retro, 'автовызов ограничен');
  assert.equal(statuses.triage, statuses.retro);
  assert.equal(statuses.tdd, 'установлен');
  assert.equal(statuses.pr, 'не найден');
});

test('instruction diff pins the fetched SHA and only inspects guidance', () => {
  const result = instructions('.', (_root, ...args) => {
    if (args[0] === 'rev-parse') return 'abc';
    assert.deepEqual(args, ['diff', '--name-only', 'HEAD', 'abc', '--', 'AGENTS.md', 'docs/agents/']);
    return 'AGENTS.md\ndocs/agents/skills.md';
  });
  assert.deepEqual(result.files, ['AGENTS.md', 'docs/agents/skills.md']);
});
