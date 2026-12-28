import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portfolioScope } from '../dist/index.js';

const rows = [
  { id: 'b', archived: false },
  { id: 'old', archived: true },
  { id: 'a', archived: false },
];

test('пустой сохранённый выбор включает все активные портфели в порядке строк', () => {
  const scope = portfolioScope(rows, { source: 'saved', ids: [] });
  assert.deepEqual(scope.selected, [rows[0], rows[2]]);
  assert.deepEqual(scope.ids, ['b', 'a']);
  assert.equal(scope.activeCount, 2);
  assert.equal(scope.allSelected, true);
});

test('явный выбор исключает недоступные и архивные портфели и не меняет порядок строк', () => {
  const scope = portfolioScope(rows, { source: 'saved', ids: ['a', 'old', 'missing', 'a', 'b'] });
  assert.deepEqual(scope.ids, ['b', 'a']);
  assert.equal(scope.allSelected, false);
  assert.deepEqual(portfolioScope(rows, { source: 'saved', ids: ['missing', 'old'] }).ids, []);
});

test('готовая выборка сохраняет пустой список и переданный признак выбора всех', () => {
  const scope = portfolioScope(rows, { source: 'resolved', ids: [], allSelected: false });
  assert.deepEqual(scope.selected, []);
  assert.equal(scope.activeCount, 2);
  assert.equal(scope.allSelected, false);
  const partial = portfolioScope(rows, { source: 'resolved', ids: ['a', 'old'], allSelected: true });
  assert.deepEqual(partial.ids, ['a']);
  assert.equal(partial.allSelected, true);
});

test('один портфель можно открыть вне сводки, включая историю архива', () => {
  const scope = portfolioScope(rows, { source: 'saved', ids: ['b'] });
  assert.equal(scope.single('old'), rows[1]);
  assert.equal(scope.single('a'), rows[2]);
  assert.equal(scope.single('missing'), undefined);
  assert.deepEqual(scope.ids, ['b']);
});
