import { createServer } from 'node:http';
import { afterEach, describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  certificateSummary,
  checkHttpRedirect,
  checkSecurityHeaders,
  checkPwa,
  checkWeb,
  normalizeVersion,
  parseAssets,
  pngDimensions,
  repositoryPwaManifest,
  runSmoke,
  versionMatches,
} from './smoke.mjs';

const servers = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

function png(width, height) {
  const buffer = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buffer);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

const webHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy':
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://telegram.org/js/telegram-web-app.js; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self'",
  'Strict-Transport-Security': 'max-age=31536000',
};

async function serve(handler) {
  const server = createServer((request, response) => {
    for (const [name, value] of Object.entries(webHeaders)) response.setHeader(name, value);
    handler(request, response);
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

describe('smoke helpers', () => {
  for (const path of ['/', '/api/health']) {
    test(`rejects missing or weakened HTTPS headers on ${path}`, () => {
      const url = new URL(path, 'https://localhost');
      const headers = new globalThis.Headers(webHeaders);
      if (path === '/api/health')
        headers.set(
          'Content-Security-Policy',
          "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        );
      checkSecurityHeaders(url, headers);
      for (const name of Object.keys(webHeaders)) {
        const broken = new globalThis.Headers(headers);
        broken.delete(name);
        assert.throws(() => checkSecurityHeaders(url, broken), new RegExp(name));
        broken.set(name, 'invalid');
        assert.throws(() => checkSecurityHeaders(url, broken), new RegExp(name));
      }
    });
  }

  test('smoke rejects report-only CSP on the API', async () => {
    const base = await serve((request, response) => {
      response.removeHeader('Content-Security-Policy');
      response.setHeader('Content-Security-Policy-Report-Only', "default-src 'none'");
      response.end('{}');
    });
    await assert.rejects(runSmoke({ url: base }), /Content-Security-Policy/);
  });

  test('normalizes and compares stable versions', () => {
    assert.equal(normalizeVersion('v1.3.0'), '1.3.0');
    assert.equal(versionMatches('1.3.0', 'v1.3.0'), true);
    assert.equal(versionMatches('1.2.0', '1.3.0'), false);
    assert.throws(() => normalizeVersion('1.3.0-rc.1'));
  });

  test('extracts built assets and PNG dimensions', () => {
    assert.deepEqual(parseAssets('<script src="/assets/app.js"></script><link href="/assets/app.css">'), [
      '/assets/app.js',
      '/assets/app.css',
    ]);
    assert.deepEqual(pngDimensions(png(192, 192)), { width: 192, height: 192 });
    assert.throws(() => pngDimensions(Buffer.alloc(24)));
  });

  test('accepts a certificate only while it remains valid for the required period', () => {
    const now = Date.parse('2026-12-17T00:00:00Z');
    const summary = certificateSummary({ valid_to: '2027-01-16T00:00:00Z' }, now, 14);
    assert.equal(summary.days, 30);
    assert.throws(() => certificateSummary({ valid_to: '2026-12-20T00:00:00Z' }, now, 14));
  });

  test('checks interface assets, version file and PWA resources', async () => {
    const base = await serve((request, response) => {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/') {
        response.setHeader('content-type', 'text/html; charset=utf-8');
        response.end(
          '<div id="root"></div><link rel="manifest" href="/manifest.webmanifest"><script src="/assets/app.js"></script>',
        );
      } else if (url.pathname === '/assets/app.js') {
        response.setHeader('content-type', 'text/javascript');
        response.end('console.log(1)');
      } else if (url.pathname === '/version.txt') {
        response.end('1.3.0\n');
      } else if (url.pathname === '/manifest.webmanifest') {
        response.setHeader('content-type', 'application/manifest+json');
        response.end(JSON.stringify(repositoryPwaManifest()));
      } else if (url.pathname === '/icons/icon-192.png') {
        response.setHeader('content-type', 'image/png');
        response.end(png(192, 192));
      } else if (url.pathname === '/icons/icon-512.png') {
        response.setHeader('content-type', 'image/png');
        response.end(png(512, 512));
      } else if (url.pathname === '/icons/icon-maskable.png') {
        response.setHeader('content-type', 'image/png');
        response.end(png(512, 512));
      } else if (url.pathname === '/sw.js') {
        response.setHeader('content-type', 'text/javascript');
        response.setHeader('cache-control', 'no-cache');
        response.end('const prefix = "mintyflow-shell-"; const cacheName = prefix + shell.version;');
      } else {
        response.statusCode = 404;
        response.end();
      }
    });
    await checkWeb(new URL(base));
    await checkPwa(new URL(base));
    assert.equal(versionMatches('1.3.0', '1.3.0'), true);
  });

  test('rejects a manifest that differs from the repository manifest', async () => {
    const base = await serve((request, response) => {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/manifest.webmanifest') {
        response.setHeader('content-type', 'application/manifest+json');
        response.end(JSON.stringify({ ...repositoryPwaManifest(), start_url: '/' }));
      } else {
        response.statusCode = 404;
        response.end();
      }
    });
    await assert.rejects(checkPwa(new URL(base)), /не совпадает с apps\/web\/public\/manifest\.webmanifest/);
  });

  test('checks the plain HTTP redirect to HTTPS', async () => {
    const headers = (location) => ({
      get: (name) => (name.toLowerCase() === 'location' ? location : null),
    });
    await checkHttpRedirect('https://example.test', async (requestUrl) => {
      assert.equal(requestUrl, 'http://example.test/');
      return { status: 308, headers: headers('https://example.test/') };
    });
    await assert.rejects(
      checkHttpRedirect('https://example.test', async () => ({ status: 200, headers: headers(null) })),
      /HTTP не перенаправляется/,
    );
    await assert.rejects(
      checkHttpRedirect('https://example.test', async () => ({
        status: 308,
        headers: headers('https://other.test/'),
      })),
      /Неверный адрес/,
    );
  });

  test('reports a missing asset', async () => {
    const base = await serve((request, response) => {
      if (request.url === '/') {
        response.setHeader('content-type', 'text/html');
        response.end(
          '<div id="root"></div><link rel="manifest" href="/manifest.webmanifest"><script src="/assets/missing.js"></script>',
        );
      } else {
        response.statusCode = 404;
        response.end();
      }
    });
    await assert.rejects(checkWeb(new URL(base)), /missing\.js.*HTTP 404/);
  });
});

test('required production smoke fails before network access if credentials are missing', async () => {
  const saved = process.env.MINTYFLOW_SMOKE_PASSWORD;
  delete process.env.MINTYFLOW_SMOKE_PASSWORD;
  try {
    await assert.rejects(
      runSmoke({ profile: 'production', requireAuth: true, url: 'http://localhost', expectedVersion: '1.0.0' }),
      /MINTYFLOW_SMOKE_PASSWORD/,
    );
  } finally {
    if (saved !== undefined) process.env.MINTYFLOW_SMOKE_PASSWORD = saved;
  }
});
