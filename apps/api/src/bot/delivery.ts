import type { TelegramResultInput } from '@mintyflow/contracts';

export class TelegramApiError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'TelegramApiError';
  }
}

function permanentTelegramError(error: unknown) {
  return (
    error instanceof TelegramApiError && !!error.code && error.code >= 400 && error.code < 500 && error.code !== 429
  );
}

// Только ответ Telegram с кодом отказа доказывает, что запрос не принят.
export async function sendAttempt(
  send: () => Promise<unknown>,
): Promise<Omit<TelegramResultInput, 'id' | 'reservation'>> {
  try {
    await send();
    return { ok: true };
  } catch (error) {
    if (!(error instanceof TelegramApiError) || !error.code) return { ok: false, unknown: true };
    return {
      ok: false,
      permanent: permanentTelegramError(error),
      ...(error.retryAfter && { retryAfter: error.retryAfter }),
      error: error.code === 403 ? 'blocked' : 'refused',
    };
  }
}
