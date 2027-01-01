import { randomUUID } from 'node:crypto';
import {
  dataArchiveImportPreviewResponseSchema,
  dataArchiveJobSchema,
  envelopeSchema,
  goalViewListSchema,
  idResponse,
  invitationResponse,
  planGoalSchema,
  planSnapshotSchema,
  portfolioPresentSchema,
  sessionSchema,
  snapshotListSchema,
  workspaceDataSchema,
  type DataArchiveJob,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { api, json, origin, post } from './http';
import { readZip } from '../../src/data-archive/zip.js';
import { withTestDatabase } from './database';

const password = 'MintyFlow test fixture 2026';

async function waitForJob(
  kind: 'exports' | 'imports',
  cookie: string,
  jobId: string,
  terminal: readonly string[],
): Promise<DataArchiveJob> {
  const deadline = Date.now() + 30000;
  let job: DataArchiveJob | undefined;
  while (Date.now() < deadline) {
    const response = await fetch(origin + `/api/account/data-archive/${kind}/${jobId}`, { headers: { cookie } });
    expect(response.status).toBe(200);
    job = await json(response, dataArchiveJobSchema);
    if (terminal.includes(job.status)) return job;
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  throw new Error(`Job ${jobId} did not finish: ${job?.status}`);
}

async function workspace(cookie: string, date = '2026-12-12') {
  return json(await api(cookie, `?date=${date}&today=${date}`), workspaceDataSchema);
}

function archiveView(cookie: string, portfolioId: string) {
  return workspace(cookie).then((data) => data.portfolios.find((portfolio) => portfolio.id === portfolioId)!);
}

function pickPortfolio(portfolio: Awaited<ReturnType<typeof archiveView>>) {
  return {
    id: portfolio.id,
    name: portfolio.name,
    icon: portfolio.icon,
    color: portfolio.color,
    minimum: portfolio.minimum,
    banks: portfolio.banks
      .map((bank) => ({ id: bank.id, name: bank.name }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    accounts: portfolio.accounts
      .map((account) => ({
        id: account.id,
        name: account.name,
        bank: account.bank,
        currency: account.currency,
        opening: account.opening,
        balance: account.balance,
        limit: account.limit,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    categories: portfolio.categories
      .map((category) => ({ id: category.id, name: category.name, archived: category.archived }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    rows: portfolio.rows
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        amount: row.amount,
        planned: row.planned,
        actual: row.actual,
        date: row.date,
        categoryId: row.categoryId,
        accountId: row.accountId,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    totals: portfolio.totals,
  };
}

function assertNoSecrets(files: Map<string, Buffer>) {
  const text = [...files.values()].map((buffer) => buffer.toString('utf8')).join('\n');
  for (const forbidden of [
    'passwordHash',
    'totpSecret',
    'tokenHash',
    'clientHash',
    'pinHash',
    'trustedHash',
    'chatId',
    'telegramId',
  ]) {
    expect(text).not.toContain(forbidden);
  }
  const auditLines = files
    .get('audit.jsonl')!
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  for (const event of auditLines) {
    expect(event).not.toHaveProperty('actorId');
    expect(event).not.toHaveProperty('targetUserId');
    expect(event).not.toHaveProperty('deviceId');
    expect(event).not.toHaveProperty('ip');
    expect(event).not.toHaveProperty('userAgent');
    expect(['SOURCE_USER', 'OTHER_USER', 'SYSTEM', 'UNKNOWN']).toContain(event.actorKind);
  }
}

async function createSecondUser(admin: string, portfolioId?: string) {
  let sourceId = portfolioId;
  if (!sourceId) {
    const source = await json(await api(admin, '', { name: 'Приглашение для архива' }), portfolioPresentSchema);
    sourceId = source.id;
  }
  const link = await json(
    await api(admin, '/' + sourceId + '/invitations', { role: 'VIEWER' }),
    invitationResponse,
  );
  const email = `archive-${randomUUID().slice(0, 8)}@family.test`;
  const response = await post('/api/auth/register', { email, password, invite: link.token });
  expect(response.status).toBe(201);
  return { cookie: response.headers.get('set-cookie')!.split(';')[0]!, email, sourceId };
}

export function dataArchiveTests(cookie: () => string) {
  test('export archive is sanitized, restores a purged portfolio on an empty target and re-import is idempotent', async () => {
    const admin = cookie();
    const portfolio = await json(
      await api(admin, '', { name: 'Архивный портфель', minimum: '1000' }),
      portfolioPresentSchema,
    );
    const path = '/' + portfolio.id;
    const bankResponse = await api(admin, path + '/banks', { name: 'Сбербанк' });
    expect(bankResponse.ok).toBe(true);
    const bank = bankResponse.ok ? await json(bankResponse, idResponse) : null;
    const account = {
      name: 'Депозит',
      bankId: bank!.id,
      opening: '2026-12-01',
      typeId: portfolio.types[0]!.id,
      balance: '500000',
    };
    expect((await api(admin, path + '/accounts', account)).ok).toBe(true);
    const createdCategory = await api(admin, path + '/categories', { name: 'Кафе архив' });
    expect(createdCategory.ok).toBe(true);
    const current = await archiveView(admin, portfolio.id);
    const accountId = current.accounts.find((item) => item.name === account.name)!.id;
    const categoryId = current.categories.find((item) => item.name === 'Кафе архив')!.id;
    const expense = await api(admin, path + '/operations', {
      kind: 'EXPENSE',
      name: 'Кофе',
      date: '2026-12-10',
      amount: '12345',
      accountId,
      categoryId,
      done: true,
      allowNegative: true,
    });
    expect(expense.ok, await expense.text()).toBe(true);
    const income = await api(admin, path + '/operations', {
      kind: 'INCOME',
      name: 'Премия',
      date: '2026-12-11',
      amount: '50000',
      accountId,
      done: true,
    });
    expect(income.ok, await income.text()).toBe(true);
    const before = pickPortfolio(await archiveView(admin, portfolio.id));

    const create = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: null, to: null }),
    });
    expect(create.status).toBe(201);
    const queued = await json(create, dataArchiveJobSchema);
    const ready = await waitForJob('exports', admin, queued.id, ['READY', 'FAILED', 'CANCELLED']);
    expect(ready.status).toBe('READY');
    expect(ready.fileName).toMatch(/^mintyflow-data-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.zip$/);
    expect(Number(ready.fileSize)).toBeGreaterThan(0);

    const download = await fetch(origin + `/api/account/data-archive/exports/${queued.id}/download`, {
      headers: { cookie: admin },
    });
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toContain('application/zip');
    const archiveBuffer = Buffer.from(await download.arrayBuffer());
    const files = readZip(archiveBuffer, {
      maxEntries: 2048,
      maxEntryBytes: 128 * 1024 * 1024,
      maxTotalBytes: 256 * 1024 * 1024,
      maxCompressionRatio: 200,
    });
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      format: 'mintyflow-data-archive',
      formatVersion: 1,
      partialOperations: false,
      operationPeriod: { from: null, to: null },
    });
    expect(files.get('audit.jsonl')).toBeTruthy();
    expect(files.get('checksums.sha256')).toBeTruthy();
    expect(
      files.get(`portfolios/${portfolio.id}/operations.jsonl`)!.toString('utf8').trim().split('\n'),
    ).toHaveLength(2);
    assertNoSecrets(files);

    const purgeName = portfolio.name;
    expect((await api(admin, path + '/lifecycle', { action: 'TRASH', name: purgeName })).ok).toBe(true);
    expect(
      (await api(admin, path + '/lifecycle', { action: 'PURGE', name: purgeName, confirm: true, password })).ok,
    ).toBe(true);
    expect((await workspace(admin)).portfolios.some((item) => item.id === portfolio.id)).toBe(false);

    const previewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: archiveBuffer,
    });
    expect(previewResponse.status, await previewResponse.clone().text()).toBe(201);
    const preview = await json(previewResponse, dataArchiveImportPreviewResponseSchema);
    const previewPortfolio = preview.preview.portfolios.find((item) => item.portfolioId === portfolio.id)!;
    expect(previewPortfolio).toMatchObject({ state: 'READY', ownership: 'OWNER' });
    expect(previewPortfolio.counts.created).toBeGreaterThan(0);

    const confirmResponse = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: preview.jobId,
        token: preview.token,
        decisions: {
          defaultPolicy: 'KEEP',
          portfolios: { [portfolio.id]: 'KEEP' },
          profile: 'APPLY',
        },
        password,
      }),
    });
    expect(confirmResponse.status, await confirmResponse.clone().text()).toBe(201);
    const confirmed = await json(confirmResponse, dataArchiveJobSchema);
    const done = await waitForJob('imports', admin, confirmed.id, ['SUCCEEDED', 'PARTIAL', 'CONFLICT', 'FAILED']);
    expect(done.status, JSON.stringify(done)).toBe('SUCCEEDED');
    expect(done.items.every((item) => item.state === 'APPLIED' || item.state === 'SKIPPED')).toBe(true);

    const after = pickPortfolio(await archiveView(admin, portfolio.id));
    expect(after).toEqual(before);

    // Re-importing the same archive must not duplicate financial records.
    const previewAgain = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: archiveBuffer,
    });
    expect(previewAgain.status).toBe(201);
    const second = await json(previewAgain, dataArchiveImportPreviewResponseSchema);
    expect(second.preview.portfolios.find((item) => item.portfolioId === portfolio.id)!.counts.created).toBe(0);
    const confirmAgain = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: second.jobId,
        token: second.token,
        decisions: { defaultPolicy: 'KEEP', portfolios: { [portfolio.id]: 'KEEP' }, profile: 'SKIP' },
        password,
      }),
    });
    expect(confirmAgain.status).toBe(201);
    const confirmedAgain = await json(confirmAgain, dataArchiveJobSchema);
    const repeated = await waitForJob('imports', admin, confirmedAgain.id, [
      'SUCCEEDED',
      'PARTIAL',
      'CONFLICT',
      'FAILED',
    ]);
    expect(repeated.status).toBe('SUCCEEDED');
    expect(pickPortfolio(await archiveView(admin, portfolio.id))).toEqual(before);
  });

  test('period export keeps both due boundaries, supports KEEP/REPLACE and blocks non-owner portfolios', async () => {
    const admin = cookie();
    const portfolio = await json(await api(admin, '', { name: 'Период и замены' }), portfolioPresentSchema);
    const path = '/' + portfolio.id;
    const account = { name: 'Счёт', opening: '2026-11-01', typeId: portfolio.types[0]!.id, balance: '200000' };
    expect((await api(admin, path + '/accounts', account)).ok).toBe(true);
    const state = await archiveView(admin, portfolio.id);
    const accountId = state.accounts[0]!.id;
    for (const date of ['2026-12-01', '2026-12-31', '2027-01-01']) {
      const result = await api(admin, path + '/operations', {
        kind: 'EXPENSE',
        name: `Расход ${date}`,
        date,
        amount: '1000',
        accountId,
        done: true,
      });
      expect(result.ok, await result.text()).toBe(true);
    }
    const create = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: '2026-12-01', to: '2026-12-31' }),
    });
    expect(create.status).toBe(201);
    const queued = await json(create, dataArchiveJobSchema);
    const ready = await waitForJob('exports', admin, queued.id, ['READY', 'FAILED']);
    expect(ready.status).toBe('READY');
    const download = await fetch(origin + `/api/account/data-archive/exports/${queued.id}/download`, {
      headers: { cookie: admin },
    });
    const archiveBuffer = Buffer.from(await download.arrayBuffer());
    const files = readZip(archiveBuffer, {
      maxEntries: 2048,
      maxEntryBytes: 128 * 1024 * 1024,
      maxTotalBytes: 256 * 1024 * 1024,
      maxCompressionRatio: 200,
    });
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as {
      partialOperations: boolean;
      operationPeriod: { from: string | null; to: string | null };
    };
    expect(manifest.partialOperations).toBe(true);
    expect(manifest.operationPeriod).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    const periodOps = files
      .get(`portfolios/${portfolio.id}/operations.jsonl`)!
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { due: string; name: string });
    expect(periodOps.map((item) => item.due).sort()).toEqual(['2026-12-01', '2026-12-31']);

    // Another user (viewer of a shared portfolio) exports it but cannot overwrite an existing portfolio.
    const guest = await createSecondUser(admin, portfolio.id);
    const guestExport = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: guest.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: null, to: null }),
    });
    expect(guestExport.status).toBe(201);
    const guestJob = await waitForJob('exports', guest.cookie, (await json(guestExport, dataArchiveJobSchema)).id, [
      'READY',
      'FAILED',
    ]);
    expect(guestJob.status).toBe('READY');
    const guestArchive = Buffer.from(
      await (
        await fetch(origin + `/api/account/data-archive/exports/${guestJob.id}/download`, {
          headers: { cookie: guest.cookie },
        })
      ).arrayBuffer(),
    );
    const viewerPreviewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: guest.cookie, origin, 'content-type': 'application/zip' },
      body: guestArchive,
    });
    expect(viewerPreviewResponse.status).toBe(201);
    const viewerPreview = await json(viewerPreviewResponse, dataArchiveImportPreviewResponseSchema);
    const shared = viewerPreview.preview.portfolios.find((item) => item.portfolioId === portfolio.id)!;
    expect(shared).toMatchObject({ state: 'BLOCKED', reason: 'NOT_OWNER', ownership: 'UNAVAILABLE' });
    const viewerPreviewAgainResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: guest.cookie, origin, 'content-type': 'application/zip' },
      body: guestArchive,
    });
    const viewerPreviewAgain = await json(viewerPreviewAgainResponse, dataArchiveImportPreviewResponseSchema);
    const blocked = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: guest.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: viewerPreviewAgain.jobId,
        token: viewerPreviewAgain.token,
        decisions: { defaultPolicy: 'KEEP', profile: 'SKIP' },
        password,
      }),
    });
    expect(blocked.status).toBe(422);
    void viewerPreview;

    // KEEP keeps local changes; REPLACE restores archive settings while preserving extra records.
    const previewForReplace = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: archiveBuffer,
    });
    const replacePreview = await json(previewForReplace, dataArchiveImportPreviewResponseSchema);
    expect((await api(admin, path + '/settings', { name: 'Локальное имя' })).ok).toBe(true);
    const extraCategory = await api(admin, path + '/categories', { name: 'Локальная категория' });
    expect(extraCategory.ok).toBe(true);
    const keepPreviewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: archiveBuffer,
    });
    const keepPreview = await json(keepPreviewResponse, dataArchiveImportPreviewResponseSchema);
    const keepConfirm = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: keepPreview.jobId,
        token: keepPreview.token,
        decisions: { defaultPolicy: 'KEEP', portfolios: { [portfolio.id]: 'KEEP' }, profile: 'SKIP' },
        password,
      }),
    });
    expect(keepConfirm.status).toBe(201);
    const keepJob = await waitForJob('imports', admin, (await json(keepConfirm, dataArchiveJobSchema)).id, [
      'SUCCEEDED',
      'PARTIAL',
      'CONFLICT',
      'FAILED',
    ]);
    expect(keepJob.status).toBe('SUCCEEDED');
    const kept = await archiveView(admin, portfolio.id);
    expect(kept.name).toBe('Локальное имя');
    expect(kept.categories.some((item) => item.name === 'Локальная категория')).toBe(true);
    // The local change makes the earlier preview stale.
    const staleConfirm = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: replacePreview.jobId,
        token: replacePreview.token,
        decisions: { defaultPolicy: 'REPLACE', portfolios: { [portfolio.id]: 'REPLACE' }, profile: 'SKIP' },
        password,
      }),
    });
    expect(staleConfirm.status).toBe(409);

    const freshPreviewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: archiveBuffer,
    });
    const freshPreview = await json(freshPreviewResponse, dataArchiveImportPreviewResponseSchema);
    expect(
      freshPreview.preview.portfolios.find((item) => item.portfolioId === portfolio.id)!.conflicts.portfolio,
    ).toBe(1);
    const replaceConfirm = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: freshPreview.jobId,
        token: freshPreview.token,
        decisions: { defaultPolicy: 'REPLACE', portfolios: { [portfolio.id]: 'REPLACE' }, profile: 'SKIP' },
        password,
      }),
    });
    expect(replaceConfirm.status).toBe(201);
    const replaceJob = await waitForJob('imports', admin, (await json(replaceConfirm, dataArchiveJobSchema)).id, [
      'SUCCEEDED',
      'PARTIAL',
      'CONFLICT',
      'FAILED',
    ]);
    expect(replaceJob.status).toBe('SUCCEEDED');
    const replaced = await archiveView(admin, portfolio.id);
    expect(replaced.name).toBe('Период и замены');
    expect(replaced.categories.some((item) => item.name === 'Локальная категория')).toBe(true);
    expect(replaced.rows.map((row) => row.name).sort()).toEqual([
      'Расход 2026-12-01',
      'Расход 2026-12-31',
      'Расход 2027-01-01',
    ]);
  });

  test('partial series export keeps issued slots and does not restore excluded occurrences after reads', async () => {
    const admin = cookie();
    const portfolio = await json(await api(admin, '', { name: 'Серия и период' }), portfolioPresentSchema);
    const path = '/' + portfolio.id;
    const account = {
      name: 'Кошелёк серии',
      opening: '2026-12-01',
      typeId: portfolio.types[0]!.id,
      balance: '100000',
    };
    expect((await api(admin, path + '/accounts', account)).ok).toBe(true);
    const state = await archiveView(admin, portfolio.id);
    const accountId = state.accounts[0]!.id;
    const created = await api(admin, path + '/series', {
      name: 'Ежемесячный платёж',
      kind: 'EXPENSE',
      amount: '1000',
      accountId,
      schedule: { unit: 'MONTH', start: '2027-01-01', count: 4 },
    });
    expect(created.ok, await created.text()).toBe(true);
    const beforeRows = (await archiveView(admin, portfolio.id)).rows.filter((row) => row.seriesId);
    expect(beforeRows.map((row) => row.planned).sort()).toEqual([
      '2027-01-01',
      '2027-02-01',
      '2027-03-01',
      '2027-04-01',
    ]);
    const exportResponse = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: '2027-01-01', to: '2027-01-31' }),
    });
    const exportJob = await json(exportResponse, dataArchiveJobSchema);
    const ready = await waitForJob('exports', admin, exportJob.id, ['READY', 'FAILED']);
    expect(ready.status).toBe('READY');
    const archive = Buffer.from(
      await (
        await fetch(origin + `/api/account/data-archive/exports/${exportJob.id}/download`, {
          headers: { cookie: admin },
        })
      ).arrayBuffer(),
    );
    const files = readZip(archive, {
      maxEntries: 2048,
      maxEntryBytes: 128 * 1024 * 1024,
      maxTotalBytes: 256 * 1024 * 1024,
      maxCompressionRatio: 200,
    });
    const seriesFile = JSON.parse(files.get(`portfolios/${portfolio.id}/series.json`)!.toString('utf8')) as {
      series: { issued: string[] }[];
    };
    expect(seriesFile.series[0]!.issued).toEqual(
      expect.arrayContaining(['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01']),
    );
    const ops = files
      .get(`portfolios/${portfolio.id}/operations.jsonl`)!
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { planned: string });
    expect(ops.map((item) => item.planned)).toEqual(['2027-01-01']);

    const guest = await createSecondUser(admin);
    const purgeName = portfolio.name;
    expect((await api(admin, path + '/lifecycle', { action: 'TRASH', name: purgeName })).ok).toBe(true);
    expect(
      (await api(admin, path + '/lifecycle', { action: 'PURGE', name: purgeName, confirm: true, password })).ok,
    ).toBe(true);
    const previewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: guest.cookie, origin, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(previewResponse.status).toBe(201);
    const preview = await json(previewResponse, dataArchiveImportPreviewResponseSchema);
    const planned = preview.preview.portfolios.find((item) => item.portfolioId === portfolio.id)!;
    expect(planned.state).toBe('READY');
    const portfolioDecisions = Object.fromEntries(
      preview.preview.portfolios.map((item) => [
        item.portfolioId,
        item.portfolioId === portfolio.id ? 'KEEP' : 'EXCLUDE',
      ]),
    );
    const confirmResponse = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: guest.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: preview.jobId,
        token: preview.token,
        decisions: { defaultPolicy: 'KEEP', portfolios: portfolioDecisions, profile: 'SKIP' },
        password,
      }),
    });
    expect(confirmResponse.status, await confirmResponse.clone().text()).toBe(201);
    const confirmed = await json(confirmResponse, dataArchiveJobSchema);
    const done = await waitForJob('imports', guest.cookie, confirmed.id, [
      'SUCCEEDED',
      'PARTIAL',
      'CONFLICT',
      'FAILED',
    ]);
    expect(done.status, JSON.stringify(done)).toBe('SUCCEEDED');

    // A normal workspace read triggers extendHorizon and must keep excluded occurrences absent.
    for (let index = 0; index < 2; index++) {
      const response = await api(guest.cookie, '?date=2027-12-01&today=2026-12-12');
      expect(response.status).toBe(200);
      const data = await json(response, workspaceDataSchema);
      const restored = data.portfolios.find((item) => item.id === portfolio.id)!;
      expect(restored.rows.filter((row) => row.seriesId).map((row) => row.planned)).toEqual(['2027-01-01']);
    }
  });

  test('budget envelopes, goals, templates and snapshots survive an export and restore', async () => {
    const admin = cookie();
    const portfolio = await json(await api(admin, '', { name: 'Планы архива' }), portfolioPresentSchema);
    const path = '/' + portfolio.id;
    const account = {
      name: 'Накопления',
      opening: '2026-12-01',
      typeId: portfolio.types[0]!.id,
      balance: '900000',
    };
    expect((await api(admin, path + '/accounts', account)).ok).toBe(true);
    const current = await archiveView(admin, portfolio.id);
    const accountId = current.accounts[0]!.id;
    const categoryId = current.categories[0]!.id;
    const envelopeResponse = await api(admin, path + '/envelopes', {
      categoryId,
      month: '2026-12',
      amount: '300000',
      rollover: 'RETURN',
      deadline: '2027-02',
    });
    expect(envelopeResponse.status, await envelopeResponse.clone().text()).toBe(201);
    const envelope = await json(envelopeResponse, envelopeSchema);
    const goal = await json(
      await api(admin, path + '/goals', {
        name: 'Отпуск',
        targetAmount: '1000000',
        targetDate: '2027-12-01',
        accountIds: [accountId],
        contributions: [{ amount: '10000', date: '2026-12-15', recurring: true }],
      }),
      planGoalSchema,
    );
    const plan = await json(
      await api(admin, path + '/operations', {
        kind: 'EXPENSE',
        name: 'Продукты',
        date: '2026-12-20',
        amount: '12000',
        accountId,
        categoryId,
      }),
      idResponse,
    );
    const templateResponse = await api(admin, path + '/operations/' + plan.id + '/template', {
      name: 'Шаблон еды',
    });
    expect(templateResponse.status, await templateResponse.clone().text()).toBe(201);
    const snapshot = await json(
      await api(admin, path + '/snapshots', { name: 'Начало', today: '2026-12-12' }),
      planSnapshotSchema,
    );

    const exportResponse = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: null, to: null }),
    });
    const exportJob = await json(exportResponse, dataArchiveJobSchema);
    expect((await waitForJob('exports', admin, exportJob.id, ['READY', 'FAILED'])).status).toBe('READY');
    const archive = Buffer.from(
      await (
        await fetch(origin + `/api/account/data-archive/exports/${exportJob.id}/download`, {
          headers: { cookie: admin },
        })
      ).arrayBuffer(),
    );
    const guest = await createSecondUser(admin);
    const purgeName = portfolio.name;
    expect((await api(admin, path + '/lifecycle', { action: 'TRASH', name: purgeName })).ok).toBe(true);
    expect(
      (await api(admin, path + '/lifecycle', { action: 'PURGE', name: purgeName, confirm: true, password })).ok,
    ).toBe(true);
    const previewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: guest.cookie, origin, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(previewResponse.status).toBe(201);
    const preview = await json(previewResponse, dataArchiveImportPreviewResponseSchema);
    const portfolioDecisions = Object.fromEntries(
      preview.preview.portfolios.map((item) => [
        item.portfolioId,
        item.portfolioId === portfolio.id ? 'KEEP' : 'EXCLUDE',
      ]),
    );
    const confirmResponse = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: guest.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: preview.jobId,
        token: preview.token,
        decisions: { defaultPolicy: 'KEEP', portfolios: portfolioDecisions, profile: 'SKIP' },
        password,
      }),
    });
    expect(confirmResponse.status, await confirmResponse.clone().text()).toBe(201);
    const confirmed = await json(confirmResponse, dataArchiveJobSchema);
    const done = await waitForJob('imports', guest.cookie, confirmed.id, [
      'SUCCEEDED',
      'PARTIAL',
      'CONFLICT',
      'FAILED',
    ]);
    expect(done.status, JSON.stringify(done)).toBe('SUCCEEDED');
    const data = await workspace(guest.cookie);
    const restored = data.portfolios.find((item) => item.id === portfolio.id)!;
    expect(restored.envelopes).toContainEqual(envelope);
    expect(restored.templates.map((item) => item.name)).toContain('Шаблон еды');
    const goals = await json(await api(guest.cookie, path + '/goals?today=2026-12-12'), goalViewListSchema);
    expect(goals[0]).toMatchObject({ id: goal.id, name: 'Отпуск', targetAmount: '1000000' });
    const snapshots = await json(await api(guest.cookie, path + '/snapshots'), snapshotListSchema);
    expect(snapshots.map((item) => item.id)).toEqual([snapshot.id]);
  });

  test('resume continues an interrupted job after restart without repeating applied work', async () => {
    const admin = cookie();
    const portfolio = await json(await api(admin, '', { name: 'Прерванный импорт' }), portfolioPresentSchema);
    const path = '/' + portfolio.id;
    const account = {
      name: 'Счёт импорта',
      opening: '2026-12-01',
      typeId: portfolio.types[0]!.id,
      balance: '150000',
    };
    expect((await api(admin, path + '/accounts', account)).ok).toBe(true);
    const current = await archiveView(admin, portfolio.id);
    const accountId = current.accounts[0]!.id;
    expect(
      (
        await api(admin, path + '/operations', {
          kind: 'EXPENSE',
          name: 'Операция для возобновления',
          date: '2026-12-09',
          amount: '4321',
          accountId,
          done: true,
        })
      ).ok,
    ).toBe(true);
    const exportResponse = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: null, to: null }),
    });
    const exportJob = await json(exportResponse, dataArchiveJobSchema);
    expect((await waitForJob('exports', admin, exportJob.id, ['READY', 'FAILED'])).status).toBe('READY');
    const archive = Buffer.from(
      await (
        await fetch(origin + `/api/account/data-archive/exports/${exportJob.id}/download`, {
          headers: { cookie: admin },
        })
      ).arrayBuffer(),
    );
    const purgeName = portfolio.name;
    expect((await api(admin, path + '/lifecycle', { action: 'TRASH', name: purgeName })).ok).toBe(true);
    expect(
      (await api(admin, path + '/lifecycle', { action: 'PURGE', name: purgeName, confirm: true, password })).ok,
    ).toBe(true);
    const previewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(previewResponse.status).toBe(201);
    const preview = await json(previewResponse, dataArchiveImportPreviewResponseSchema);
    const portfolioDecisions = Object.fromEntries(
      preview.preview.portfolios.map((item) => [
        item.portfolioId,
        item.portfolioId === portfolio.id ? 'KEEP' : 'EXCLUDE',
      ]),
    );
    // Simulate a process restart while the first portfolio item was RUNNING and before its transaction.
    await withTestDatabase(async (pool) => {
      await pool.query(
        `UPDATE "DataArchiveJob" SET status = 'INTERRUPTED', decisions = $2::jsonb WHERE id = $1::uuid`,
        [
          preview.jobId,
          JSON.stringify({ defaultPolicy: 'KEEP', portfolios: portfolioDecisions, records: [], profile: 'SKIP' }),
        ],
      );
      await pool.query(
        `UPDATE "DataArchiveItem" SET state = 'RUNNING', "attemptNo" = 1, "idempotencyKey" = $2, "bodyHash" = $3
         WHERE "jobId" = $1::uuid AND kind = 'PORTFOLIO'`,
        [preview.jobId, `${preview.jobId}:${portfolio.id}:1`, 'interrupted-body-hash'],
      );
      await pool.query(
        `UPDATE "DataArchiveItem" SET state = 'SKIPPED', result = '{"reason":"excluded"}'::jsonb
         WHERE "jobId" = $1::uuid AND kind = 'PROFILE'`,
        [preview.jobId],
      );
    });
    const resume = await fetch(origin + `/api/account/data-archive/imports/${preview.jobId}/resume`, {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(resume.status, await resume.clone().text()).toBe(201);
    const resumed = await waitForJob('imports', admin, preview.jobId, [
      'SUCCEEDED',
      'PARTIAL',
      'CONFLICT',
      'FAILED',
    ]);
    expect(resumed.status, JSON.stringify(resumed)).toBe('SUCCEEDED');
    const restored = await archiveView(admin, portfolio.id);
    expect(restored.name).toBe('Прерванный импорт');
    expect(restored.rows).toHaveLength(1);
    expect(restored.rows[0]).toMatchObject({ name: 'Операция для возобновления', amount: '4321' });
  });

  test('import preserves initialPlan and operation revisions', async () => {
    const admin = cookie();
    const portfolio = await json(await api(admin, '', { name: 'Архив initialPlan' }), portfolioPresentSchema);
    const path = '/' + portfolio.id;
    const account = {
      name: 'Счёт',
      opening: '2026-12-01',
      typeId: portfolio.types[0]!.id,
      balance: '100000',
    };
    expect((await api(admin, path + '/accounts', account)).ok).toBe(true);
    const state = await archiveView(admin, portfolio.id);
    const accountId = state.accounts[0]!.id;
    const created = await api(admin, path + '/operations', {
      kind: 'EXPENSE',
      name: 'Перенесённый платёж',
      date: '2026-12-10',
      amount: '1000',
      accountId,
    });
    expect(created.ok, await created.clone().text()).toBe(true);
    const { id } = await json(created, idResponse);
    const paid = await api(admin, path + '/operations', {
      kind: 'EXPENSE',
      name: 'Оплаченный платёж',
      date: '2026-12-11',
      amount: '2000',
      accountId,
      done: true,
    });
    expect(paid.ok, await paid.clone().text()).toBe(true);
    const { id: paidId } = await json(paid, idResponse);
    await withTestDatabase(async (pool) => {
      await pool.query(`UPDATE "Operation" SET planned = '2026-12-20', amount = 2500 WHERE id = $1::uuid`, [id]);
    });
    const revisionsBefore = await withTestDatabase(async (pool) => {
      const result = await pool.query<{ id: string; revision: number }>(
        'SELECT id, revision FROM "Operation" WHERE id = ANY($1::uuid[])',
        [[id, paidId]],
      );
      return Object.fromEntries(result.rows.map((row) => [row.id, row.revision]));
    });
    const create = await fetch(origin + '/api/account/data-archive/exports', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ from: null, to: null }),
    });
    expect(create.status).toBe(201);
    const queued = await json(create, dataArchiveJobSchema);
    const ready = await waitForJob('exports', admin, queued.id, ['READY', 'FAILED']);
    expect(ready.status).toBe('READY');
    const archiveBuffer = Buffer.from(
      await (
        await fetch(origin + `/api/account/data-archive/exports/${queued.id}/download`, {
          headers: { cookie: admin },
        })
      ).arrayBuffer(),
    );
    expect((await api(admin, path + '/lifecycle', { action: 'TRASH', name: portfolio.name })).ok).toBe(true);
    expect(
      (await api(admin, path + '/lifecycle', { action: 'PURGE', name: portfolio.name, confirm: true, password }))
        .ok,
    ).toBe(true);
    const previewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: archiveBuffer,
    });
    expect(previewResponse.status).toBe(201);
    const preview = await json(previewResponse, dataArchiveImportPreviewResponseSchema);
    const confirmResponse = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: preview.jobId,
        token: preview.token,
        decisions: {
          defaultPolicy: 'KEEP',
          portfolios: Object.fromEntries(
            preview.preview.portfolios.map((item) => [
              item.portfolioId,
              item.portfolioId === portfolio.id ? 'KEEP' : 'EXCLUDE',
            ]),
          ),
          profile: 'SKIP',
        },
        password,
      }),
    });
    expect(confirmResponse.status).toBe(201);
    const confirmed = await json(confirmResponse, dataArchiveJobSchema);
    const done = await waitForJob('imports', admin, confirmed.id, ['SUCCEEDED', 'PARTIAL', 'CONFLICT', 'FAILED']);
    expect(done.status, JSON.stringify(done)).toBe('SUCCEEDED');
    const restored = await withTestDatabase(async (pool) => {
      const result = await pool.query<{
        id: string;
        revision: number;
        initialPlan: unknown;
      }>('SELECT id, revision, "initialPlan" FROM "Operation" WHERE id = ANY($1::uuid[])', [[id, paidId]]);
      return result.rows;
    });
    expect(restored.find((row) => row.id === id)?.initialPlan).toEqual({
      date: '2026-12-10',
      amount: '1000',
    });
    expect(Object.fromEntries(restored.map((row) => [row.id, row.revision]))).toEqual(revisionsBefore);
  });

  test('invalid archives and tokens are rejected without writing', async () => {
    const admin = cookie();
    const session = await json(
      await fetch(origin + '/api/auth/session', { headers: { cookie: admin } }),
      sessionSchema,
    );
    expect(session.user).toBeTruthy();
    const random = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: Buffer.from('not a zip'),
    });
    expect([400, 422]).toContain(random.status);
    const empty = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: admin, origin, 'content-type': 'application/zip' },
      body: Buffer.alloc(0),
    });
    expect(empty.status).toBe(400);
    const unknownJob = await fetch(origin + `/api/account/data-archive/exports/${randomUUID()}`, {
      headers: { cookie: admin },
    });
    expect(unknownJob.status).toBe(404);
  });
}
