import { notificationSettingsSchema } from '@mintyflow/contracts';
import { expect } from 'vitest';
import { origin, json } from './http.js';

export async function allowTelegramDetails(cookie: string) {
  const url = origin + '/api/notification-settings';
  const headers = { origin, cookie, 'content-type': 'application/json' };
  const { version } = await json(await fetch(url, { headers }), notificationSettingsSchema);
  const changes = [
    {
      scope: { channel: 'telegram' },
      values: { privacy: 'detailed', details: ['amount', 'operation', 'portfolio', 'participant', 'account'] },
    },
  ];
  expect((await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ version, changes }) })).status).toBe(
    200,
  );
}
