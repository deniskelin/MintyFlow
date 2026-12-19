import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const E2E_PROJECT = process.env.MINTYFLOW_E2E_PROJECT || 'mintyflow-e2e';
export const E2E_PORT = process.env.MINTYFLOW_E2E_PORT || '14173';
export const BASE_URL = process.env.MINTYFLOW_E2E_ORIGIN || `http://localhost:${E2E_PORT}`;
export const E2E_EXTERNAL = process.env.MINTYFLOW_E2E_EXTERNAL === '1';

export const ADMIN = {
  email: 'first@example.test',
  password: 'mintyflow-e2e-admin-password',
};

export const ADMIN_STATE = join(tmpdir(), `${E2E_PROJECT}-admin-state.json`);

export function money(value) {
  const text = String(value).replace(/\s+/g, '').replace(',', '.');
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const amount = BigInt((whole || '0') + fraction.padEnd(2, '0').slice(0, 2));
  return (negative ? '-' : '') + amount.toString();
}

export function uniqueEmail(prefix) {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.test`;
}

export function uniquePassword() {
  return randomUUID();
}
