import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const origin = 'http://web:8080';

test('health and web report the version from version.txt', async () => {
  const expected = readFileSync('/workspace/version.txt', 'utf8').trim();
  const healthResponse = await fetch(origin + '/api/health');
  expect(healthResponse.status).toBe(200);
  expect(healthResponse.headers.get('cache-control')).toContain('no-store');
  expect(await healthResponse.json()).toEqual({ status: 'ok', database: 'ok', version: expected });
  const versionResponse = await fetch(origin + '/version.txt');
  expect(versionResponse.status).toBe(200);
  expect((await versionResponse.text()).trim()).toBe(expected);
});

test('the standalone app links a valid manifest and full-size icons', async () => {
  const html = await (await fetch(origin)).text();
  expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
  const response = await fetch(origin + '/manifest.webmanifest');
  expect(response.headers.get('content-type')).toContain('application/manifest+json');
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    name: 'MintyFlow',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    lang: 'ru',
  });
  for (const size of [192, 512]) {
    const icon = manifest.icons.find((i: { sizes: string }) => i.sizes === size + 'x' + size);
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
