import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkMigrations, migrationName } from './migrations.mjs';
import { exitCodeForSignal, runWithSignalCleanup } from './linux-e2e.mjs';
import {
  budgetSummary,
  largestChunks,
  measure,
  exceeded,
  limits,
  tolerance,
  toleratedLimits,
  nextLimits,
  updateSourceLimits,
  updateDocumentLimits,
} from '../../apps/web/scripts/check-bundle-size.mjs';

test('initial imports include shared CSS once, lazy chunks stay separate', () => {
  const manifest = {
    'index.html': { file: 'index.js', imports: ['shared'], dynamicImports: ['lazy'] },
    shared: { file: 'shared.js', css: ['theme.css'], imports: ['index.html'] },
    lazy: { file: 'lazy.js', imports: ['shared'] },
  };
  const files = new Map([
    ['index.js', 10],
    ['shared.js', 5],
    ['theme.css', 3],
    ['lazy.js', 7],
  ]);
  assert.deepEqual(measure(manifest, files), { initialJs: 15, initial: 18, deferred: 7, total: 25 });
  assert.deepEqual(largestChunks(manifest, files, 'deferred'), [{ file: 'lazy.js', bytes: 7 }]);
  assert.deepEqual(largestChunks(manifest, files, 'initial'), [
    { file: 'index.js', bytes: 10 },
    { file: 'shared.js', bytes: 5 },
    { file: 'theme.css', bytes: 3 },
  ]);
  assert.equal(largestChunks(manifest, files, 'total', 2).length, 2);
  files.delete('theme.css');
  assert.throws(() => measure(manifest, files), /theme.css/);
  for (const key of Object.keys(limits)) {
    const limit = limits[key] * 1024;
    assert.deepEqual(exceeded({ [key]: limit }), []);
    assert.deepEqual(exceeded({ [key]: limit + 1 }), [key]);
    const allowed = (limits[key] + tolerance[key]) * 1024;
    assert.deepEqual(exceeded({ [key]: allowed }, toleratedLimits()), []);
    assert.deepEqual(exceeded({ [key]: allowed + 1 }, toleratedLimits()), [key]);
  }
});

test('bundle update raises limits with 1 KiB headroom and updates documentation row', () => {
  const current = { initial: 100, deferred: 200, total: 300 };
  const bytes = { initial: 100 * 1024, deferred: 200 * 1024 + 1, total: 301 * 1024 };
  assert.deepEqual(nextLimits(bytes, current), { initial: 101, deferred: 202, total: 302 });
  assert.deepEqual(nextLimits({ initial: 1, deferred: 1, total: 2 }, current), current);

  const source = '// комментарий\nexport const limits = { initial: 375, deferred: 322, total: 695 };\n';
  assert.equal(
    updateSourceLimits(source, { initial: 101, deferred: 202, total: 302 }),
    '// комментарий\nexport const limits = { initial: 101, deferred: 202, total: 302 };\n',
  );
  assert.throws(() => updateSourceLimits('нет строки', current), /одна строка limits/);

  const markdown = '| Что | — | — | — | — |\n| Лимиты с примерами | — | 375 | 322 | 695 |\n';
  assert.equal(
    updateDocumentLimits(markdown, { initial: 101, deferred: 202, total: 302 }),
    '| Что | — | — | — | — |\n| Лимиты с примерами | — | 101 | 202 | 302 |\n',
  );
  assert.throws(() => updateDocumentLimits('| Лимиты | нет |', current), /одна строка «Лимиты/);
});

test('documented bundle limits match check-bundle-size.mjs', () => {
  const doc = readFileSync(new URL('../../docs/guides/development.md', import.meta.url), 'utf8');
  const rows = [...doc.matchAll(/^\|\s*Лимиты[^|\n]*\|\s*—\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/gm)];
  assert.equal(
    rows.length,
    1,
    'В docs/guides/development.md должна быть ровно одна действующая строка «Лимиты…», найдено ' + rows.length,
  );
  const row = rows[0];
  assert.deepEqual({ initial: Number(row[1]), deferred: Number(row[2]), total: Number(row[3]) }, limits);
});

test('E2E opens settings with current section names', () => {
  const specs = readdirSync(new URL('../../e2e/', import.meta.url)).filter((file) => file.endsWith('.spec.mjs'));
  const legacyCall = /(?:openSettingsSection|showSettingsSection)\([^)]*['"]Приложение и состояние системы['"]/;
  const offenders = specs.filter((file) =>
    legacyCall.test(readFileSync(new URL('../../e2e/' + file, import.meta.url), 'utf8')),
  );
  assert.deepEqual(offenders, []);
});

test('build cache action pins Buildx and BuildKit and exports reset configuration', () => {
  const action = readFileSync(new URL('../../.github/actions/build-cache/action.yml', import.meta.url), 'utf8');
  assert.match(action, /docker\/setup-buildx-action@[0-9a-f]{40}/);
  const setup = action.slice(action.indexOf('docker/setup-buildx-action'));
  const name = setup.match(/^\s*name: ([A-Za-z0-9_.-]+)$/m)?.[1];
  const image = setup.match(/^\s*image=(\S+@sha256:[0-9a-f]{64})$/m)?.[1];
  assert.ok(name, 'В build-cache не задано имя builder');
  assert.ok(image, 'В build-cache не закреплён образ BuildKit по дайджесту');
  assert.match(setup, /^\s*version: v\d+\.\d+\.\d+$/m);
  assert.ok(action.includes(`MINTYFLOW_BUILDX_BUILDER=${name}`));
  assert.ok(action.includes(`MINTYFLOW_BUILDX_IMAGE=${image}`));
});

test('bundle summary prints exact byte overage and remaining balance', () => {
  assert.match(budgetSummary('Вся сборка', 630 * 1024 + 10, 630), /645130 \/ 645120 Б gzip.*перерасход 10 Б/);
  assert.match(budgetSummary('Вся сборка', 630 * 1024 - 10, 630), /645110 \/ 645120 Б gzip.*запас 10 Б/);
});

test('linux e2e cleanup runs once on interruption and restores listeners', async () => {
  const processRef = new EventEmitter();
  let finish;
  let cleaned = 0;
  const signals = [];
  const pending = runWithSignalCleanup({
    processRef,
    cleanup: async () => {
      cleaned += 1;
    },
    onSignal: (signal) => signals.push(signal),
    run: () => new Promise((resolve) => (finish = resolve)),
  });
  processRef.emit('SIGTERM');
  processRef.emit('SIGINT');
  finish();
  await pending;
  assert.deepEqual(signals, ['SIGTERM']);
  assert.equal(cleaned, 1);
  assert.equal(processRef.exitCode, 143);
  assert.equal(exitCodeForSignal('SIGINT'), 130);
  assert.equal(exitCodeForSignal('SIGHUP'), 129);
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) assert.equal(processRef.listenerCount(signal), 0);
});

test('linux e2e normal completion cleans resources without a signal exit code', async () => {
  const processRef = new EventEmitter();
  let cleaned = 0;
  const result = await runWithSignalCleanup({
    processRef,
    cleanup: async () => {
      cleaned += 1;
    },
    run: async () => 'ok',
  });
  assert.equal(result, 'ok');
  assert.equal(cleaned, 1);
  assert.equal(processRef.exitCode, undefined);
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) assert.equal(processRef.listenerCount(signal), 0);
});

test('migration generator uses UTC, rejects traversal and detects concurrent timestamps', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'minty-migration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const now = new Date('2026-12-27T23:59:59.001Z');
  const first = migrationName('new_field', now);
  assert.match(first, /^20261227235959001_[0-9a-f]{12}_new_field$/);
  assert.throws(() => migrationName('../outside'));
  const add = (name) => {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'migration.sql'), 'SELECT 1;');
  };
  add(first);
  checkMigrations(dir, []);
  const second = migrationName('new_field', now);
  assert.notEqual(first, second);
  add(second);
  assert.throws(() => checkMigrations(dir, []), /Повторная/);
});
