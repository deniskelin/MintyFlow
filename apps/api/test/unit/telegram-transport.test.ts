import { test, expect, vi } from 'vitest';
import { sendAttempt, TelegramApiError } from '../../src/bot/delivery.js';

test('подменный транспорт вызывается один раз, ошибка без ответа не считается отказом', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error('timeout'))
    .mockRejectedValueOnce(new TelegramApiError('private', 429, 123))
    .mockRejectedValueOnce(new TelegramApiError('private', 403));
  expect(await sendAttempt(send)).toEqual({ ok: true });
  expect(await sendAttempt(send)).toEqual({ ok: false, unknown: true });
  expect(await sendAttempt(send)).toEqual({ ok: false, permanent: false, retryAfter: 123, error: 'refused' });
  expect(await sendAttempt(send)).toEqual({ ok: false, permanent: true, error: 'blocked' });
  expect(send).toHaveBeenCalledTimes(4);
});
