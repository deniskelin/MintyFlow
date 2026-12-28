import { readFileSync } from 'node:fs';
import { healthSchema } from '@mintyflow/contracts';
import { expect, test } from 'vitest';
import { json, origin } from './http';

interface Manifest {
  name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  lang?: string;
  icons: { sizes: string; src: string }[];
}

function parseManifest(value: unknown): Manifest {
  if (!value || typeof value !== 'object') throw new TypeError('manifest');
  const manifest = value as {
    name?: string;
    start_url?: string;
    scope?: string;
    display?: string;
    lang?: string;
    icons?: unknown;
  };
  if (!Array.isArray(manifest.icons)) throw new TypeError('icons');
  const icons = (manifest.icons as unknown[]).map((item) => {
    if (!item || typeof item !== 'object') throw new TypeError('icon');
    const icon = item as { sizes?: unknown; src?: unknown };
    if (typeof icon.sizes !== 'string' || typeof icon.src !== 'string') throw new TypeError('icon');
    return { sizes: icon.sizes, src: icon.src };
  });
  return {
    name: manifest.name,
    start_url: manifest.start_url,
    scope: manifest.scope,
    display: manifest.display,
    lang: manifest.lang,
    icons,
  };
}

test('health and web report the version from version.txt', async () => {
  const expected = readFileSync('/workspace/version.txt', 'utf8').trim();
  const healthResponse = await fetch(origin + '/api/health');
  expect(healthResponse.status).toBe(200);
  expect(healthResponse.headers.get('cache-control')).toContain('no-store');
  expect(await json(healthResponse, healthSchema)).toEqual({ status: 'ok', database: 'ok', version: expected });
  const versionResponse = await fetch(origin + '/version.txt');
  expect(versionResponse.status).toBe(200);
  expect((await versionResponse.text()).trim()).toBe(expected);
});

test('the standalone app links a valid manifest and full-size icons', async () => {
  const html = await (await fetch(origin)).text();
  expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
  const response = await fetch(origin + '/manifest.webmanifest');
  expect(response.headers.get('content-type')).toContain('application/manifest+json');
  const manifest = await json(response, { parse: parseManifest });
  const expected = JSON.parse(
    readFileSync(new URL('../../../../apps/web/public/manifest.webmanifest', import.meta.url), 'utf8'),
  ) as Manifest;
  expect(manifest).toMatchObject({
    name: expected.name,
    start_url: expected.start_url,
    scope: expected.scope,
    display: expected.display,
    lang: expected.lang,
  });
  for (const size of [192, 512]) {
    const icon = manifest.icons.find((i) => i.sizes === size + 'x' + size)!;
    expect(icon.src).toMatch(/^\/[^/]/);
    const image = await fetch(origin + icon.src);
    expect(image.headers.get('content-type')).toBe('image/png');
    const png = Buffer.from(await image.arrayBuffer());
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  }
});

test('worker can update and the SPA fallback never handles API requests or missing assets', async () => {
  const worker = await fetch(origin + '/sw.js');
  expect(worker.headers.get('content-type')).toContain('javascript');
  expect(worker.headers.get('cache-control')).toContain('no-cache');
  expect((await fetch(origin + '/api/unknown')).status).toBe(404);
  expect((await fetch(origin + '/assets/missing.js')).status).toBe(404);
  expect((await fetch(origin + '/calendar')).headers.get('content-type')).toContain('text/html');
});
