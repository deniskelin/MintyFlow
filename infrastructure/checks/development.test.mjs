import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkMigrations, migrationName } from './migrations.mjs';
import { budgetSummary, measure, exceeded, limits } from '../../apps/web/scripts/check-bundle-size.mjs';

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
  files.delete('theme.css');
  assert.throws(() => measure(manifest, files), /theme.css/);
  for (const key of Object.keys(limits)) {
    assert.deepEqual(exceeded({ [key]: limits[key] * 1024 }), []);
    assert.deepEqual(exceeded({ [key]: limits[key] * 1024 + 1 }), [key]);
  }
});

test('documented bundle limits match check-bundle-size.mjs', () => {
  const doc = readFileSync(new URL('../../docs/guides/development.md', import.meta.url), 'utf8');
  const row = doc.match(/^\|\s*Лимиты[^|\n]*\|\s*—\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/m);
  assert.ok(row, 'В docs/guides/development.md нет строки лимитов бюджета веб-сборки');
  assert.deepEqual({ initial: Number(row[1]), deferred: Number(row[2]), total: Number(row[3]) }, limits);
});

test('application and production compose enable icon color references', () => {
  for (const file of ['../../compose.yaml', '../../infrastructure/production/compose.yaml']) {
    const compose = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(compose, /ICON_COLOR_REFERENCES_ENABLED:\s*["']1["']/, file);
  }
});

test('E2E opens settings with current section names', () => {
  const specs = readdirSync(new URL('../../e2e/', import.meta.url)).filter((file) => file.endsWith('.spec.mjs'));
  const legacyCall = /(?:openSettingsSection|showSettingsSection)\([^)]*['"]Приложение и состояние системы['"]/;
  const offenders = specs.filter((file) =>
    legacyCall.test(readFileSync(new URL('../../e2e/' + file, import.meta.url), 'utf8')),
  );
  assert.deepEqual(offenders, []);
});

test('bundle summary prints exact byte overage and remaining balance', () => {
  assert.match(budgetSummary('Вся сборка', 630 * 1024 + 10, 630), /645130 \/ 645120 Б gzip.*перерасход 10 Б/);
  assert.match(budgetSummary('Вся сборка', 630 * 1024 - 10, 630), /645110 \/ 645120 Б gzip.*запас 10 Б/);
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
