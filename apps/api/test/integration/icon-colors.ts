import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  accountSchema,
  dataArchiveImportPreviewResponseSchema,
  dataArchiveJobSchema,
  portfolioPresentSchema,
  sessionSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { sha256Hex } from '../../src/data-archive/canonical.js';
import { readZip, writeZipFromFiles } from '../../src/data-archive/zip.js';
import { testDatabase, withTestDatabase } from './database';
import { api, json, jsonObject, origin, post } from './http';

const password = 'MintyFlow test fixture 2026';
const archiveLimits = {
  maxEntries: 2048,
  maxEntryBytes: 128 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxCompressionRatio: 200,
};

async function workspace(cookie: string) {
  const response = await api(cookie, '?date=2026-12-12&today=2026-12-12');
  expect(response.status).toBe(200);
  return json(response, workspaceDataSchema);
}

async function withOpenRegistration<T>(admin: string, run: () => Promise<T>) {
  const opened = await post('/api/admin/registration', { open: true, password }, admin);
  expect(opened.status).toBe(204);
  try {
    return await run();
  } finally {
    const closed = await post('/api/admin/registration', { open: false, password }, admin);
    expect(closed.status).toBe(204);
  }
}

async function registerFreshUser(admin: string) {
  return withOpenRegistration(admin, async () => {
    const response = await post('/api/auth/register', {
      email: `icon-colors-${randomUUID().slice(0, 8)}@example.test`,
      password,
    });
    expect(response.status).toBe(201);
    return response.headers.get('set-cookie')!.split(';')[0]!;
  });
}

async function waitForArchiveJob(kind: 'exports' | 'imports', cookie: string, jobId: string) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const response = await fetch(origin + `/api/account/data-archive/${kind}/${jobId}`, { headers: { cookie } });
    expect(response.status).toBe(200);
    const job = await json(response, dataArchiveJobSchema);
    if (
      ['READY', 'AWAITING_CONFIRM', 'SUCCEEDED', 'PARTIAL', 'CONFLICT', 'FAILED', 'CANCELLED'].includes(job.status)
    )
      return job;
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  throw new Error(`Archive job ${jobId} did not finish`);
}

async function exportArchive(cookie: string) {
  const response = await fetch(origin + '/api/account/data-archive/exports', {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ from: null, to: null }),
  });
  expect(response.status).toBe(201);
  const queued = await json(response, dataArchiveJobSchema);
  const ready = await waitForArchiveJob('exports', cookie, queued.id);
  expect(ready.status).toBe('READY');
  const download = await fetch(origin + `/api/account/data-archive/exports/${queued.id}/download`, {
    headers: { cookie },
  });
  expect(download.status).toBe(200);
  return Buffer.from(await download.arrayBuffer());
}

async function rewriteArchive(
  archive: Buffer,
  mutate: (
    files: Map<string, Buffer>,
    manifest: { files: { path: string; size: number; sha256: string }[] },
  ) => void,
) {
  const files = readZip(archive, archiveLimits);
  const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as {
    files: { path: string; size: number; sha256: string }[];
  };
  mutate(files, manifest);
  for (const entry of manifest.files) {
    const content = files.get(entry.path);
    if (!content) throw new Error(`Archive file missing: ${entry.path}`);
    entry.size = content.length;
    entry.sha256 = sha256Hex(content);
  }
  const manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
  files.set('manifest.json', manifestBuffer);
  const checksums = [
    { path: 'manifest.json', sha256: sha256Hex(manifestBuffer) },
    ...manifest.files.map((entry) => ({ path: entry.path, sha256: entry.sha256 })),
  ]
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    .map((entry) => `${entry.sha256}  ${entry.path}`)
    .join('\n');
  files.set('checksums.sha256', Buffer.from(checksums + '\n', 'utf8'));
  const dir = await mkdtemp(join(tmpdir(), 'mintyflow-icon-colors-archive-'));
  try {
    await mkdir(dir, { recursive: true });
    const entries: { name: string; path: string }[] = [];
    let index = 0;
    for (const [name, content] of files) {
      const path = join(dir, `${index++}.bin`);
      await writeFile(path, content);
      entries.push({ name, path });
    }
    const destination = join(dir, 'archive.zip');
    await writeZipFromFiles(destination, entries);
    return await readFile(destination);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function iconColorTests(cookie: () => string) {
  test('legacy default color migration converts only #059669 to theme', async () => {
    const migrations = join(__dirname, '../../prisma/migrations');
    const name = (await readdir(migrations)).find((entry) => entry.endsWith('_theme_default_icon_color'));
    if (!name) throw new Error('Миграция цвета не найдена');
    const sql = await readFile(join(migrations, name, 'migration.sql'), 'utf8');
    const pool = testDatabase();
    const client = await pool.connect();
    const schema = `migration_${randomUUID().replaceAll('-', '')}`;
    try {
      await client.query('BEGIN');
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`CREATE TABLE ${schema}."Portfolio" (id integer PRIMARY KEY, color text NOT NULL)`);
      await client.query(`CREATE TABLE ${schema}."Account" (id integer PRIMARY KEY, color text)`);
      await client.query(`CREATE TABLE ${schema}."Category" (id integer PRIMARY KEY, color text)`);
      await client.query(
        `INSERT INTO ${schema}."Portfolio" (id, color) VALUES (1, '#059669'), (2, '#A94DC1'), (3, 'theme')`,
      );
      await client.query(
        `INSERT INTO ${schema}."Account" (id, color) VALUES (1, '#059669'), (2, '#A94DC1'), (3, NULL), (4, 'palette:popular:red')`,
      );
      await client.query(
        `INSERT INTO ${schema}."Category" (id, color) VALUES (1, '#059669'), (2, '#A94DC1'), (3, NULL)`,
      );
      await client.query(`SET LOCAL search_path TO ${schema}`);
      await client.query(sql);
      const portfolios = await client.query<{ color: string }>('SELECT color FROM "Portfolio" ORDER BY id');
      const accounts = await client.query<{ color: string | null }>('SELECT color FROM "Account" ORDER BY id');
      const categories = await client.query<{ color: string | null }>('SELECT color FROM "Category" ORDER BY id');
      expect(portfolios.rows.map((row) => row.color)).toEqual(['theme', '#A94DC1', 'theme']);
      expect(accounts.rows.map((row) => row.color)).toEqual(['theme', '#A94DC1', null, 'palette:popular:red']);
      expect(categories.rows.map((row) => row.color)).toEqual(['theme', '#A94DC1', null]);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
      await pool.end();
    }
  });

  test('portfolio creation defaults and update preserve explicit and unknown color references', async () => {
    const admin = await registerFreshUser(cookie());
    const defaultColor = 'theme';
    const plain = await json(await api(admin, '', { name: 'Цвет без явного значения' }), portfolioPresentSchema);
    expect(plain.color).toBe(defaultColor);

    for (const [input, expected] of [
      ['theme', 'theme'],
      ['palette:popular:emerald', 'palette:popular:emerald'],
      ['palette:vivid:red', 'palette:vivid:red'],
      ['#A94DC1', '#a94dc1'],
    ] as const) {
      const created = await json(
        await api(admin, '', { name: `Цвет ${input}`.slice(0, 60), color: input }),
        portfolioPresentSchema,
      );
      expect(created.color).toBe(expected);
    }

    for (const color of [
      null,
      'THEME',
      'palette:popular:unknown',
      'palette:popular:red:extra',
      'palette:popular:-red',
      '#abc',
      '#gggggg',
      '',
      'red',
    ]) {
      expect((await api(admin, '', { name: 'Неверный цвет', color })).status).toBe(400);
    }

    const portfolio = await json(
      await api(admin, '', { name: 'Исходный цвет', color: '#A94DC1' }),
      portfolioPresentSchema,
    );
    const path = '/' + portfolio.id + '/settings';
    expect(portfolio.color).toBe('#a94dc1');
    expect((await api(admin, path, { name: 'Без изменения цвета' })).status).toBe(204);
    expect((await workspace(admin)).portfolios.find((item) => item.id === portfolio.id)!.color).toBe('#a94dc1');

    expect((await api(admin, path, { name: 'Новый hex', color: '#B2C3D4' })).status).toBe(204);
    let current = (await workspace(admin)).portfolios.find((item) => item.id === portfolio.id)!;
    expect(current.color).toBe('#b2c3d4');
    expect((await api(admin, path, { name: 'Палитра', color: 'palette:popular:emerald' })).status).toBe(204);
    current = (await workspace(admin)).portfolios.find((item) => item.id === portfolio.id)!;
    expect(current.color).toBe('palette:popular:emerald');

    for (const color of [null, 'palette:popular:unknown', '#abc', 'THEME']) {
      expect((await api(admin, path, { name: 'Не обновляется', color })).status).toBe(400);
    }
    current = (await workspace(admin)).portfolios.find((item) => item.id === portfolio.id)!;
    expect(current.color).toBe('palette:popular:emerald');

    await withTestDatabase((pool) =>
      pool.query('UPDATE "Portfolio" SET color = $1 WHERE id = $2::uuid', ['palette:future:red', portfolio.id]),
    );
    expect((await api(admin, path, { name: 'Старая неизвестная ссылка' })).status).toBe(204);
    current = (await workspace(admin)).portfolios.find((item) => item.id === portfolio.id)!;
    expect(current.color).toBe('palette:future:red');
    expect((await api(admin, path, { name: 'Явная неизвестная', color: 'palette:future:red' })).status).toBe(400);
    current = (await workspace(admin)).portfolios.find((item) => item.id === portfolio.id)!;
    expect(current.color).toBe('palette:future:red');
  });

  test('category color follows icon invariant on creation and update', async () => {
    const admin = await registerFreshUser(cookie());
    const defaultColor = 'theme';
    const portfolio = await json(await api(admin, '', { name: 'Категории и цвета' }), portfolioPresentSchema);
    const root = '/' + portfolio.id;
    const tag = randomUUID().slice(0, 6);
    const create = (body: object) => api(admin, root + '/categories', body);
    const state = async () => (await workspace(admin)).portfolios.find((item) => item.id === portfolio.id)!;
    const category = async (name: string) => {
      const found = (await state()).categories.find((item) => item.name === name);
      expect(found, name).toBeDefined();
      return found!;
    };

    const noIcon = `Без значка ${tag}`;
    expect((await create({ name: noIcon })).status).toBe(204);
    expect(await category(noIcon)).toMatchObject({ icon: null, color: null });
    const nullColor = `Нулевой цвет без значка ${tag}`;
    expect((await create({ name: nullColor, color: null })).status).toBe(204);
    expect(await category(nullColor)).toMatchObject({ icon: null, color: null });

    const withIcon = `Со значком ${tag}`;
    expect((await create({ name: withIcon, icon: 'star' })).status).toBe(204);
    expect(await category(withIcon)).toMatchObject({ icon: 'star', color: defaultColor });
    const iconNullColor = `Значок и null ${tag}`;
    expect((await create({ name: iconNullColor, icon: 'star', color: null })).status).toBe(204);
    expect(await category(iconNullColor)).toMatchObject({ icon: 'star', color: defaultColor });
    const paletteCategory = `Палитра ${tag}`;
    expect((await create({ name: paletteCategory, icon: 'lucide:Flower', color: '#A94DC1' })).status).toBe(204);
    expect(await category(paletteCategory)).toMatchObject({ icon: 'lucide:Flower', color: '#a94dc1' });

    for (const color of ['theme', 'palette:popular:red', '#a94dc1']) {
      expect((await create({ name: `Цвет без значка ${tag}`, color })).status).toBe(400);
    }
    expect(
      (await create({ name: `Неверная ссылка ${tag}`, icon: 'star', color: 'palette:future:red' })).status,
    ).toBe(400);
    expect(
      (await create({ name: `Неизвестный цвет ${tag}`, icon: 'star', color: 'palette:popular:unknown' })).status,
    ).toBe(400);

    const path = (id: string) => root + '/categories/' + id;
    const created = await category(noIcon);
    expect((await api(admin, path(created.id), { name: noIcon + ' переименована' })).status).toBe(204);
    const renamed = (await state()).categories.find((item) => item.id === created.id)!;
    expect(renamed).toMatchObject({ icon: null, color: null });
    expect((await api(admin, path(created.id), { name: noIcon + ' цвет без значка', color: 'theme' })).status).toBe(
      400,
    );
    expect((await api(admin, path(created.id), { name: noIcon + ' null', color: null })).status).toBe(204);

    const coloredPath = path((await category(paletteCategory)).id);
    expect((await api(admin, coloredPath, { name: paletteCategory, color: 'palette:popular:red' })).status).toBe(
      204,
    );
    expect((await category(paletteCategory)).color).toBe('palette:popular:red');
    expect((await api(admin, coloredPath, { name: paletteCategory, color: '#ABCDEF' })).status).toBe(204);
    expect((await category(paletteCategory)).color).toBe('#abcdef');
    expect((await api(admin, coloredPath, { name: paletteCategory, color: null })).status).toBe(204);
    expect(await category(paletteCategory)).toMatchObject({ icon: 'lucide:Flower', color: null });
    expect((await api(admin, coloredPath, { name: paletteCategory, color: 'theme' })).status).toBe(204);
    expect((await api(admin, coloredPath, { name: paletteCategory, icon: null })).status).toBe(204);
    expect(await category(paletteCategory)).toMatchObject({ icon: null, color: null });
    expect((await api(admin, coloredPath, { name: paletteCategory, icon: 'star', color: 'theme' })).status).toBe(
      204,
    );
    expect((await api(admin, coloredPath, { name: paletteCategory, icon: null, color: null })).status).toBe(204);
    expect(await category(paletteCategory)).toMatchObject({ icon: null, color: null });
    expect((await api(admin, coloredPath, { name: paletteCategory, icon: 'star', color: 'theme' })).status).toBe(
      204,
    );
    expect(
      (await api(admin, coloredPath, { name: paletteCategory, icon: null, color: 'palette:popular:red' })).status,
    ).toBe(400);
    expect(await category(paletteCategory)).toMatchObject({ icon: 'star', color: 'theme' });

    const legacyName = `Унаследованная ${tag}`;
    expect((await create({ name: legacyName, icon: 'star', color: '#123456' })).status).toBe(204);
    const legacy = await category(legacyName);
    await withTestDatabase((pool) =>
      pool.query('UPDATE "Category" SET icon = NULL, color = $1 WHERE id = $2::uuid', ['#ABCDEF', legacy.id]),
    );
    expect((await api(admin, path(legacy.id), { name: legacyName + ' переименована' })).status).toBe(204);
    expect(await category(legacyName + ' переименована')).toMatchObject({ icon: null, color: '#ABCDEF' });
    expect((await api(admin, path(legacy.id), { name: legacyName + ' цвет', color: '#123456' })).status).toBe(400);
    expect((await api(admin, path(legacy.id), { name: legacyName + ' значок', icon: 'home' })).status).toBe(204);
    expect(await category(legacyName + ' значок')).toMatchObject({ icon: 'home', color: '#ABCDEF' });

    const unknownName = `Неизвестная ссылка ${tag}`;
    expect((await create({ name: unknownName, icon: 'star', color: '#123456' })).status).toBe(204);
    const unknown = await category(unknownName);
    await withTestDatabase((pool) =>
      pool.query('UPDATE "Category" SET color = $1 WHERE id = $2::uuid', ['palette:future:red', unknown.id]),
    );
    expect((await api(admin, path(unknown.id), { name: unknownName + ' переименована' })).status).toBe(204);
    expect(await category(unknownName + ' переименована')).toMatchObject({
      icon: 'star',
      color: 'palette:future:red',
    });
    expect((await api(admin, path(unknown.id), { name: unknownName, icon: 'home' })).status).toBe(204);
    expect(await category(unknownName)).toMatchObject({ icon: 'home', color: 'palette:future:red' });
    expect((await api(admin, path(unknown.id), { name: unknownName, color: 'palette:future:red' })).status).toBe(
      400,
    );
  });

  test('account and account type colors accept references, explicit clearing and only hex for types', async () => {
    const admin = await registerFreshUser(cookie());
    const defaultColor = 'theme';
    const portfolio = await json(await api(admin, '', { name: 'Счета и цвета' }), portfolioPresentSchema);
    const root = '/' + portfolio.id;
    const debitType = portfolio.types.find((item) => item.base === 'DEBIT')!;
    const state = async () => (await workspace(admin)).portfolios.find((item) => item.id === portfolio.id)!;

    const typeInput = {
      name: 'Тип цвета',
      base: 'SAVINGS',
      free: false,
      savings: true,
      net: true,
      icon: 'bank',
      since: '2026-01-01',
      color: '#A94DC1',
    };
    expect((await api(admin, root + '/types', typeInput)).ok).toBe(true);
    const createdType = (await state()).types.find((item) => item.name === typeInput.name)!;
    expect(createdType.color).toBe('#a94dc1');

    for (const color of ['theme', 'palette:popular:red', null, '#abc', 'red']) {
      expect((await api(admin, root + '/types', { ...typeInput, color })).status).toBe(400);
    }
    expect((await api(admin, root + '/types', { ...typeInput, color: undefined })).status).toBe(400);

    const typePath = root + '/types/' + createdType.id;
    expect((await api(admin, typePath, { ...typeInput, since: '2026-02-01', color: undefined })).status).toBe(204);
    expect((await api(admin, typePath, { ...typeInput, since: '2026-03-01', color: '#112233' })).status).toBe(204);
    expect((await state()).types.find((item) => item.id === createdType.id)!.color).toBe('#a94dc1');
    for (const color of [null, 'theme', 'palette:popular:red', '#abc']) {
      expect((await api(admin, typePath, { ...typeInput, since: '2026-04-01', color })).status).toBe(400);
    }
    expect((await state()).types.find((item) => item.id === createdType.id)!.color).toBe('#a94dc1');

    const accountBase = (name: string, extra: object) => ({
      name,
      typeId: debitType.id,
      opening: '2026-01-01',
      balance: '0',
      ...extra,
    });
    const first = await api(admin, root + '/accounts', accountBase('Без цвета', {}));
    expect(first.status).toBe(200);
    const firstAccount = await json(first, accountSchema);
    expect(firstAccount.color).toBe(defaultColor);

    const nullColor = await api(admin, root + '/accounts', accountBase('Null цвет', { color: null, icon: null }));
    expect(nullColor.status).toBe(200);
    expect((await json(nullColor, accountSchema)).color).toBe(defaultColor);

    for (const [input, expected] of [
      ['theme', 'theme'],
      ['palette:popular:sky', 'palette:popular:sky'],
      ['#A94DC1', '#a94dc1'],
    ] as const) {
      const response = await api(admin, root + '/accounts', accountBase(`Счёт ${input}`, { color: input }));
      expect(response.status).toBe(200);
      expect((await json(response, accountSchema)).color).toBe(expected);
    }
    const colorWithoutIcon = await api(
      admin,
      root + '/accounts',
      accountBase('Цвет без значка', { color: 'palette:popular:green', icon: null }),
    );
    expect(colorWithoutIcon.status).toBe(200);
    expect((await json(colorWithoutIcon, accountSchema)).color).toBe('palette:popular:green');

    for (const color of ['palette:future:red', 'palette:popular:unknown', '#abc', 'THEME', 'red']) {
      expect((await api(admin, root + '/accounts', accountBase('Неверный счёт', { color }))).status).toBe(400);
    }

    const colored = await json(
      await api(admin, root + '/accounts', accountBase('Цветной счёт', { color: '#A94DC1', icon: 'star' })),
      accountSchema,
    );
    const accountPath = root + '/accounts/' + colored.id;
    expect(colored.color).toBe('#a94dc1');

    const update = (body: object) =>
      api(admin, accountPath, { name: 'Цветной счёт', since: '2026-01-01', ...body });
    expect((await update({})).status).toBe(204);
    let current = (await state()).accounts.find((item) => item.id === colored.id)!;
    expect(current).toMatchObject({ icon: 'star', color: '#a94dc1' });

    expect((await update({ color: 'palette:popular:violet' })).status).toBe(204);
    current = (await state()).accounts.find((item) => item.id === colored.id)!;
    expect(current.color).toBe('palette:popular:violet');
    expect((await update({ icon: null })).status).toBe(204);
    current = (await state()).accounts.find((item) => item.id === colored.id)!;
    expect(current).toMatchObject({ icon: null, color: 'palette:popular:violet' });
    expect((await update({ icon: 'star', color: null })).status).toBe(204);
    current = (await state()).accounts.find((item) => item.id === colored.id)!;
    expect(current).toMatchObject({ icon: 'star', color: null });
    expect((await update({ color: '#B2C3D4' })).status).toBe(204);
    expect((await state()).accounts.find((item) => item.id === colored.id)!.color).toBe('#b2c3d4');
    for (const color of ['palette:future:red', '#abc']) {
      expect((await update({ color })).status).toBe(400);
    }
    expect((await state()).accounts.find((item) => item.id === colored.id)!.color).toBe('#b2c3d4');

    await withTestDatabase((pool) =>
      pool.query('UPDATE "Account" SET color = $1 WHERE id = $2::uuid', ['palette:future:red', colored.id]),
    );
    expect((await update({})).status).toBe(204);
    expect((await state()).accounts.find((item) => item.id === colored.id)!.color).toBe('palette:future:red');
    expect((await update({ color: 'palette:future:red' })).status).toBe(400);
  });

  test('personal portfolio created during onboarding uses the server creation default', async () => {
    const admin = cookie();
    const user = await registerFreshUser(admin);
    expect((await api(user, '/skip', {})).status).toBe(204);
    const personal = (await workspace(user)).portfolios.find((item) => item.name === 'Личный');
    expect(personal).toBeDefined();
    expect(personal!.color).toBe('theme');
  });

  test('archive keeps references and old hex, imports AccountType null and rejects invalid links before writing', async () => {
    const admin = cookie();
    const owner = await registerFreshUser(admin);
    const portfolio = await json(
      await api(owner, '', { name: 'Архив цветов', color: 'palette:popular:teal' }),
      portfolioPresentSchema,
    );
    const root = '/' + portfolio.id;
    expect((await api(owner, root + '/categories', { name: 'Тема', icon: 'star', color: 'theme' })).status).toBe(
      204,
    );
    expect(
      (
        await api(owner, root + '/categories', {
          name: 'Палитра',
          icon: 'home',
          color: 'palette:popular:red',
        })
      ).status,
    ).toBe(204);
    expect((await api(owner, root + '/categories', { name: 'Без цвета' })).status).toBe(204);
    const account = await json(
      await api(owner, root + '/accounts', {
        name: 'Старый hex',
        typeId: portfolio.types[0]!.id,
        opening: '2026-01-01',
        balance: '0',
        color: '#A94DC1',
      }),
      accountSchema,
    );
    expect(account.color).toBe('#a94dc1');
    await withTestDatabase((pool) =>
      pool.query('UPDATE "Account" SET color = $1 WHERE id = $2::uuid', ['#ABCDEF', account.id]),
    );
    const exported = await exportArchive(owner);
    const archiveName = 'Архив цветов';
    expect((await api(owner, root + '/lifecycle', { action: 'TRASH', name: archiveName })).ok).toBe(true);
    expect(
      (await api(owner, root + '/lifecycle', { action: 'PURGE', name: archiveName, confirm: true, password })).ok,
    ).toBe(true);

    const target = await registerFreshUser(admin);
    const previewResponse = await fetch(origin + '/api/account/data-archive/imports/preview', {
      method: 'POST',
      headers: { cookie: target, origin, 'content-type': 'application/zip' },
      body: exported,
    });
    expect(previewResponse.status).toBe(201);
    const preview = await json(previewResponse, dataArchiveImportPreviewResponseSchema);
    const confirmResponse = await fetch(origin + '/api/account/data-archive/imports/confirm', {
      method: 'POST',
      headers: { cookie: target, origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        jobId: preview.jobId,
        token: preview.token,
        decisions: { defaultPolicy: 'KEEP', profile: 'SKIP' },
        password,
      }),
    });
    expect(confirmResponse.status, await confirmResponse.clone().text()).toBe(201);
    const confirmed = await json(confirmResponse, dataArchiveJobSchema);
    const done = await waitForArchiveJob('imports', target, confirmed.id);
    expect(done.status, JSON.stringify(done)).toBe('SUCCEEDED');
    const restored = (await workspace(target)).portfolios.find((item) => item.id === portfolio.id);
    expect(restored).toBeDefined();
    expect(restored!.color).toBe('palette:popular:teal');
    expect(restored!.categories.find((item) => item.name === 'Тема')).toMatchObject({
      icon: 'star',
      color: 'theme',
    });
    expect(restored!.categories.find((item) => item.name === 'Палитра')).toMatchObject({
      icon: 'home',
      color: 'palette:popular:red',
    });
    expect(restored!.categories.find((item) => item.name === 'Без цвета')).toMatchObject({
      icon: null,
      color: null,
    });
    expect(restored!.accounts.find((item) => item.name === 'Старый hex')).toMatchObject({ color: '#ABCDEF' });
    expect(restored!.types.some((item) => item.color === null)).toBe(true);

    const invalidCategoryArchive = await rewriteArchive(exported, (files) => {
      const path = `portfolios/${portfolio.id}/categories.json`;
      const categories = JSON.parse(files.get(path)!.toString('utf8')) as {
        categories: { name: string; color: string | null }[];
      };
      categories.categories.find((item) => item.name === 'Тема')!.color = 'palette:future:red';
      files.set(path, Buffer.from(JSON.stringify(categories), 'utf8'));
    });
    const invalidTypeArchive = await rewriteArchive(exported, (files) => {
      const path = `portfolios/${portfolio.id}/accounts.json`;
      const accounts = JSON.parse(files.get(path)!.toString('utf8')) as {
        types: { color: string | null }[];
      };
      accounts.types[0]!.color = 'theme';
      files.set(path, Buffer.from(JSON.stringify(accounts), 'utf8'));
    });

    const invalidHexArchive = await rewriteArchive(exported, (files) => {
      const path = `portfolios/${portfolio.id}/portfolio.json`;
      const data = JSON.parse(files.get(path)!.toString('utf8')) as { portfolio: { color: string } };
      data.portfolio.color = '#ABC';
      files.set(path, Buffer.from(JSON.stringify(data), 'utf8'));
    });

    const ownerSession = await json(
      await fetch(origin + '/api/auth/session', { headers: { cookie: owner } }),
      sessionSchema,
    );
    expect(ownerSession.user).toBeTruthy();
    const ownerId = ownerSession.user!.id;
    const countJobs = async () =>
      withTestDatabase(async (pool) => {
        const result = await pool.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM "DataArchiveJob" WHERE "userId" = $1::uuid',
          [ownerId],
        );
        return result.rows[0]!.count;
      });
    const before = await countJobs();
    for (const [archive, code] of [
      [invalidCategoryArchive, 'CATEGORIES_FILE'],
      [invalidTypeArchive, 'ACCOUNTS_FILE'],
      [invalidHexArchive, 'PORTFOLIO_FILE'],
    ] as const) {
      const response = await fetch(origin + '/api/account/data-archive/imports/preview', {
        method: 'POST',
        headers: { cookie: owner, origin, 'content-type': 'application/zip' },
        body: archive,
      });
      expect(response.status, code).toBe(400);
      expect(await jsonObject(response)).toMatchObject({ code });
    }
    expect(await countJobs()).toBe(before);
  });
}
