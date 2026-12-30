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
