import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { MonitorError, runMonitor } from './monitor.mjs';

const directories = [];
const servers = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

async function webhookServer() {
  const calls = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      calls.push(JSON.parse(body));
      response.statusCode = 204;
      response.end();
    });
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/hook`, calls };
}

describe('production monitor', () => {
  test('sends failure once, stays quiet on repeated failure and reports recovery without leaking secrets', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'mintyflow-monitor-'));
    directories.push(directory);
    const stateFile = join(directory, 'state.json');
    const hook = await webhookServer();
    const secret = 'topsecret-value';
    const failureChecks = [
      {
        name: 'disk',
        run: async () => {
          throw new MonitorError('свободно мало места');
        },
      },
      {
        name: 'api',
        run: async () => {
          throw new Error(`unexpected ${secret}`);
        },
      },
    ];
    const first = await runMonitor({ checks: failureChecks, stateFile, webhook: hook.url });
    assert.equal(first.notification, 'failure');
    assert.equal(hook.calls.length, 1);
    assert.equal(hook.calls[0].status, 'failure');
    assert.deepEqual(hook.calls[0].failed, ['api', 'disk']);
    assert.equal(hook.calls[0].checks.find((check) => check.name === 'api').detail, 'проверка не пройдена');
    assert.equal(JSON.stringify(hook.calls[0]).includes(secret), false);
    assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).status, 'failure');

    const second = await runMonitor({ checks: failureChecks, stateFile, webhook: hook.url });
    assert.equal(second.notification, null);
    assert.equal(hook.calls.length, 1);

    const recoveryChecks = failureChecks.map((check) => ({ name: check.name, run: async () => 'ok' }));
    const third = await runMonitor({ checks: recoveryChecks, stateFile, webhook: hook.url });
    assert.equal(third.notification, 'recovery');
    assert.equal(hook.calls.length, 2);
    assert.equal(hook.calls[1].status, 'recovery');
    assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).status, 'ok');
  });
});
