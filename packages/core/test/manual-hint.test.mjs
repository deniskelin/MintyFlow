import { test } from 'node:test';
import assert from 'node:assert/strict';
import core from '../dist/index.js';

test('normalizes names like statement descriptions', () => {
  assert.equal(core.normalizeImportText('  Ａ   Ёлка  '), 'a елка');
});

const row = {
  portfolioId: 'p',
  kind: 'EXPENSE',
  actual: true,
  group: null,
  cancelled: false,
  name: 'Ёлка центр',
  date: '2026-03-01',
  position: '9',
  accountId: 'a',
  categoryId: 'c',
  tags: ['food'],
};
const input = {
  portfolioId: 'p',
  kind: 'EXPENSE',
  name: ' елка ',
  accountId: '',
  accounts: new Set(['a']),
  categories: new Set(['c', 'd']),
  rules: [],
  rows: [row, { ...row, position: '10', tags: ['new'] }],
};
test('uses the latest matching purchase in this portfolio', () => {
  assert.deepEqual(core.manualHint(input), { accountId: 'a', categoryId: 'c', tags: ['new'] });
});
const rule = {
  id: '1',
  kind: 'EXPENSE',
  position: 1,
  accountId: 'a',
  description: 'Ёлка',
  enabled: true,
  categoryId: 'd',
  tags: ['shop'],
};
test('first enabled import rule uses the chosen or suggested account', () => {
  const rules = [{ ...rule, position: 2, categoryId: 'c' }, rule, { ...rule, position: 0, enabled: false }];
  assert.deepEqual(core.manualHint({ ...input, rules }), { accountId: 'a', categoryId: 'd', tags: ['shop'] });
  assert.equal(core.manualHint({ ...input, rules, rows: [] }), null);
});

test('ignores other portfolios, transfers, plans, cancellations and unavailable fields', () => {
  for (const patch of [
    { portfolioId: 'q' },
    { kind: 'INCOME' },
    { group: 'g' },
    { actual: false },
    { cancelled: true },
    { name: 'кафе' },
    { accountId: 'x', categoryId: 'x', tags: [] },
  ]) {
    assert.equal(core.manualHint({ ...input, rows: [{ ...row, ...patch }] }), null);
  }
  assert.equal(core.manualHint({ ...input, name: ' ' }), null);
  assert.deepEqual(core.manualHint({ ...input, accountId: 'b', rules: [rule] }), {
    accountId: 'a',
    categoryId: 'c',
    tags: ['new'],
  });
});
test('handles rules without history and falls back per field', () => {
  const globalRule = { ...rule, accountId: null };
  assert.deepEqual(core.manualHint({ ...input, rows: [], rules: [globalRule] }), {
    accountId: null,
    categoryId: 'd',
    tags: ['shop'],
  });
  assert.deepEqual(core.manualHint({ ...input, rules: [{ ...globalRule, tags: [], categoryId: 'archived' }] }), {
    accountId: 'a',
    categoryId: 'c',
    tags: ['new'],
  });
  assert.equal(
    core.manualHint({
      ...input,
      rows: [],
      rules: [
        { ...globalRule, kind: 'INCOME' },
        { ...globalRule, description: '' },
      ],
    }),
    null,
  );
});
