import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { postgresBinaryMessage } from './local-tests.mjs';

test('missing PostgreSQL message suggests PostgreSQL 17, PG_BIN and Docker fallback', () => {
  const message = postgresBinaryMessage('initdb');
  assert.match(message, /PostgreSQL «initdb»/);
  assert.match(message, /PostgreSQL 17/);
  assert.match(message, /PG_BIN/);
  assert.match(message, /mise run api-test-docker -- <аргументы vitest>/);
  assert.match(message, /mise run e2e -- <аргументы>/);
  assert.match(message, /mise run e2e-linux -- <аргументы>/);
});
