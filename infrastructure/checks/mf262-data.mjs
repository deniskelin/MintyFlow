import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';

const origin = 'http://127.0.0.1:16410';
const current = readFileSync('version.txt', 'utf8').trim();
for (const resource of [
  ['ps', '-aq'],
  ['volume', 'ls', '-q'],
  ['network', 'ls', '-q'],
]) {
  const existing = execFileSync(
    'docker',
    [...resource, '--filter', 'label=com.docker.compose.project=mf262-data'],
    { encoding: 'utf8' },
  );
  assert.equal(existing.trim(), '', 'Docker project mf262-data already in use');
}
const old = mkdtempSync(join(tmpdir(), 'mf262-data-'));
const env = { ...process.env, MF_BUILD: old, MF_DB: 'source', MF_PREFIX: '' };
function compose(...args) {
  execFileSync('docker', ['compose', '-p', 'mf262-data', '-f', 'infrastructure/checks/mf262-data.yaml', ...args], {
    env,
    stdio: 'inherit',
  });
}

async function start(version, restored = false) {
  if (!restored) {
    compose('build', '--build-arg', 'HTTP_PROXY', '--build-arg', 'HTTPS_PROXY');
    compose('run', '--rm', 'migrate');
  }
  compose('up', '-d', '--wait', 'api', 'web');
  await expect
    .poll(
      async () => {
        try {
          return (await (await fetch(origin + '/api/health')).json()).version;
        } catch {
          return null;
        }
      },
      { timeout: 30000 },
    )
    .toBe(version);
  console.log(version, env.MF_DB);
}

async function login(browser, name, register = false, invite) {
  const page = await browser.newPage({ baseURL: origin, serviceWorkers: 'block' });
  const api = async (path, data, status) => {
    const response = await page.request.fetch('/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { origin },
      data,
    });
    const text = await response.text();
    assert(status ? response.status() === status : response.ok(), path + ' ' + response.status() + ' ' + text);
    if (!status && text) return JSON.parse(text);
  };
  const { user } = await api('auth/' + (register ? 'register' : 'login'), {
    email: name + '@example.test',
    password: 'MintyFlow test fixture 2026',
    invite,
  });
  return { page, api, id: user.id, call: (path, data, status) => api('portfolios' + path, data, status) };
}

const date = '2026-12-12';
const workspace = '?today=' + date + '&date=' + date;
async function seed(owner, browser) {
  const { call } = owner;
  const { id, types } = await call('', { name: 'Общий' });
  const path = '/' + id;
  await call('', { name: 'Личный' });
  const { token } = await call(path + '/invitations', { role: 'VIEWER' });
  const viewer = await login(browser, 'viewer', true, token);
  for (const [base, balance] of [
    ['DEBIT', '30000000'],
    ['LOAN', '-10000000'],
    ['CREDIT', '-4000000'],
  ]) {
    await call(path + '/accounts', {
      name: base,
      opening: '2026-12-01',
      typeId: types.find((t) => t.base === base).id,
      balance,
      limit: base === 'CREDIT' ? '10000000' : '0',
    });
  }
  const { accounts } = (await call(workspace)).portfolios.find((p) => p.id === id);
  const account = (base) => accounts.find((a) => a.name === base).id;
  const from = account('DEBIT');
  const ops = path + '/operations';
  const plan = await call(ops, { kind: 'INCOME', name: 'Зарплата', date: '2026-12-08', amount: '16000000' });
  await call(ops + '/' + plan.id + '/confirm', { accountId: from, date: '2026-12-09', amount: '14500000' });
  for (const done of [true, false]) {
    await call('/transfers', {
      from,
      to: account('LOAN'),
      date: done ? '2026-12-10' : '2026-12-18',
      amount: '2500000',
      interest: '1000000',
      transfer: 'LOAN_PAYMENT',
      done,
    });
  }
  await call(path + '/credit/' + account('CREDIT'), {
    source: from,
    start: '2026-12-01',
    manual: [{ due: '2026-12-22', amount: '4000000' }],
    cap: '3000000',
    feeRate: 300,
    revision: 0,
  });
  const scenario = await call(path + '/scenarios', {
    name: 'Поездка',
    changes: [
      {
        type: 'ADD',
        id: randomUUID(),
        kind: 'EXPENSE',
        name: 'Билет',
        amount: '400000',
        date: '2026-12-23',
        accountId: from,
      },
    ],
  });
  return { viewer, id, scenarioId: scenario.id };
}

async function snapshot(owner, viewer, { id, scenarioId }) {
  const { call } = owner;
  const root = '/' + id;
  const state = await call(workspace);
  assert.equal(state.onboarded, true);
  const portfolios = state.portfolios;
  assert.equal(portfolios.length, 2);
  const p = portfolios.find((item) => item.id === id);
  assert.equal(p.role, 'OWNER');
  const shared = (await viewer.call(workspace)).portfolios;
  assert.deepEqual(
    shared.map((item) => [item.id, item.role]),
    [[id, 'VIEWER']],
  );
  assert.deepEqual(shared[0].totals, p.totals);
  await viewer.call(root + '/categories', { name: 'Запрет' }, 403);
  const history = await call(root + '/operations/history');
  const scenarios = await call(root + '/scenarios');
  const comparison = await call(root + '/scenarios/' + scenarioId + '/compare?today=' + date + '&horizon=12');
  const forecast = await call('/forecast?portfolio=' + id + '&start=2026-12-01&today=' + date + '&months=2');
  const balances = Object.fromEntries(p.accounts.map((a) => [a.name, a.balance]));
  console.log({
    balances,
    totals: p.totals,
    history: history.length,
    days: forecast.length,
    close: forecast.at(-1).close,
    delta: comparison.summary.totalDelta,
  });
  assert.deepEqual(balances, { DEBIT: '41000000', LOAN: '-7500000', CREDIT: '-4000000' });
  assert.equal(p.rows.filter((r) => r.transfer === 'LOAN_PAYMENT').length, 2);
  assert.equal(p.credits.length, 1);
  assert.equal(history.length, 9);
  assert.equal(p.loanRules, undefined);
  assert.equal(forecast.at(-1).close, '33500000');
  assert.equal(comparison.summary.totalDelta, '-400000');
  assert.equal(forecast.length, 62);
  return {
    roles: portfolios.map(({ id, role, name }) => ({ id, role, name })),
    accounts: p.accounts,
    totals: p.totals,
    rows: p.rows,
    history,
    credits: p.credits,
    scenarios,
    comparison,
    forecast,
  };
}

async function widgets({ page, id }) {
  const key = 'minty-home-1-' + id;
  await page.goto('/');
  await page.waitForFunction((k) => globalThis.localStorage.getItem(k), key);
  const saved = await page.evaluate((k) => {
    const value = JSON.parse(globalThis.localStorage.getItem(k));
    value.order.reverse();
    value.hidden = ['debt'];
    value.wide = ['chart'];
    value.period = { gap: 6 };
    globalThis.localStorage.setItem(k, JSON.stringify(value));
    return value;
  }, key);
  await page.reload();
  await page.waitForFunction(() => globalThis.document.documentElement.dataset.mode);
  assert.deepEqual(await page.evaluate((k) => JSON.parse(globalThis.localStorage.getItem(k)), key), saved);
  return saved;
}

async function checkWidgets({ page, api, id }, saved) {
  await page.goto('/');
  const key = 'minty-preferences-2-' + id;
  await page.waitForFunction((k) => globalThis.localStorage.getItem(k), key);
  const local = await page.evaluate((k) => JSON.parse(globalThis.localStorage.getItem(k)), key);
  const { preferences } = await api('auth/preferences');
  assert.deepEqual(local, preferences);
  assert.deepEqual(preferences.desktop, { order: saved.order, wide: saved.wide });
  assert.deepEqual(preferences.hidden, saved.hidden);
  assert.deepEqual(preferences.period, saved.period);
}

async function run(browser) {
  execFileSync('git', ['archive', 'v1.15.3', '-o', join(old, 'source.tar')]);
  execFileSync('tar', ['-xf', join(old, 'source.tar'), '-C', old]);
  compose('up', '-d', '--wait', 'source');
  await start('1.15.3');
  const owner = await login(browser, 'owner', true);
  const fixture = await seed(owner, browser);
  const saved = await widgets(owner);
  const before = await snapshot(owner, fixture.viewer, fixture);
  compose('stop', 'web', 'api');
  env.MF_BUILD = process.cwd();
  await start(current);
  await checkWidgets(owner, saved);
  const after = await snapshot(owner, fixture.viewer, fixture);
  // 1.15.3 displayed principal only. The new grouped row includes interest.
  for (const row of before.rows.filter((r) => r.transfer === 'LOAN_PAYMENT')) {
    assert.equal(row.amount, '2500000');
    assert.equal(row.delta, '-2500000');
    assert.equal(row.paid, row.actual ? '2500000' : '0');
    assert.equal(row.outstanding, row.actual ? '0' : '2500000');
    assert.equal(row.expense, '1000000');
    Object.assign(row, {
      amount: '3500000',
      delta: '-3500000',
      paid: row.actual ? '3500000' : '0',
      outstanding: row.actual ? '0' : '3500000',
    });
  }
  const { withdrawalUsage } = after.credits[0];
  assert.equal(withdrawalUsage.fee.next, before.credits[0].usage.next);
  assert.equal(withdrawalUsage.fee.planned, '0');
  assert.equal(withdrawalUsage.fee.after, '3000000');
  assert.equal(withdrawalUsage.fee.free, '3000000');
  assert.equal(withdrawalUsage.fee.used, '0');
  assert.equal(withdrawalUsage.interest, null);
  before.credits[0].withdrawalUsage = withdrawalUsage;
  assert.deepEqual(after, before);
  compose('stop', 'web', 'api');
  compose('run', '--rm', 'backup');
  compose('stop', 'source');
  compose('up', '-d', '--wait', 'restored');
  env.MF_DB = 'restored';
  env.MF_PREFIX = 'copy-';
  await start(current, true);
  const restored = await login(browser, 'owner');
  assert.equal(restored.id, owner.id);
  const restoredViewer = await login(browser, 'viewer');
  assert.equal(restoredViewer.id, fixture.viewer.id);
  await checkWidgets(restored, saved);
  assert.deepEqual(await snapshot(restored, restoredViewer, fixture), after);
  console.log('Upgrade and restore passed');
}

let browser;
try {
  browser = await chromium.launch();
  await run(browser);
} finally {
  await browser?.close();
  compose('down', '-v');
  rmSync(old, { recursive: true, force: true });
}
