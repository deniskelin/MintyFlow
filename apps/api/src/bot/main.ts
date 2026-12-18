import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { botToken, telegramInternalToken } from '../telegram-config.js';
import {
  callbackLoginToken,
  parseBotCommand,
  validCallbackLoginToken,
  validMessageLoginToken,
} from './commands.js';

const apiBase = (process.env.API_INTERNAL_URL ?? 'http://api:3000').replace(/\/$/, '');
const telegramBase = (process.env.TELEGRAM_API_URL ?? 'https://api.telegram.org').replace(/\/$/, '');
const webAppUrl = (process.env.TELEGRAM_WEBAPP_URL ?? process.env.APP_ORIGIN ?? '').trim();
const pollInterval = Number(process.env.TELEGRAM_POLL_INTERVAL_MS ?? 15_000);
const stateFile = process.env.TELEGRAM_STATE_FILE ?? '/state/offset';
let botUsername = '';
let stopped = false;

class TelegramApiError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = 'TelegramApiError';
  }
}

function permanentTelegramError(error: unknown) {
  return error instanceof TelegramApiError && (error.code === 400 || error.code === 403);
}

function log(message: string, error?: unknown) {
  if (error === undefined) console.log(`[telegram] ${message}`);
  else console.error(`[telegram] ${message}:`, error instanceof Error ? error.message : error);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function telegram<T = unknown>(method: string, payload: object = {}): Promise<T> {
  const token = botToken();
  if (!token) throw new Error('Токен Telegram не задан');
  const response = await fetch(`${telegramBase}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(method === 'getUpdates' ? 40_000 : 15_000),
  });
  const result = (await response.json().catch(() => ({ ok: false, description: `HTTP ${response.status}` }))) as {
    ok: boolean;
    result?: T;
    error_code?: number;
    description?: string;
  };
  if (!result.ok) throw new TelegramApiError(result.description || `HTTP ${response.status}`, result.error_code);
  return result.result as T;
}

async function internal<T = unknown>(path: string, body: object = {}): Promise<T> {
  const response = await fetch(`${apiBase}/api/internal/telegram/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mintyflow-internal': telegramInternalToken() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`MintyFlow API ${path}: HTTP ${response.status}`);
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

function openButton() {
  if (!webAppUrl) return undefined;
  const button = webAppUrl.startsWith('https://')
    ? { text: 'Открыть MintyFlow', web_app: { url: webAppUrl } }
    : { text: 'Открыть MintyFlow', url: webAppUrl };
  return { inline_keyboard: [[button]] };
}

async function reply(chatId: string, text: string, withButton = true) {
  try {
    const replyMarkup = withButton ? openButton() : undefined;
    await telegram('sendMessage', {
      chat_id: chatId,
      text,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  } catch (error) {
    log('Не удалось ответить в чат', error);
  }
}

type TelegramUpdate = {
  update_id: number;
  message?: {
    chat: { id: number };
    from?: { id: number; username?: string; first_name?: string; is_bot?: boolean };
    text?: string;
  };
  callback_query?: {
    id: string;
    from?: { id: number; username?: string; first_name?: string; is_bot?: boolean };
    message?: { chat: { id: number }; message_id: number };
    data?: string;
  };
};

async function handleMessage(update: TelegramUpdate) {
  const message = update.message;
  if (!message?.text?.startsWith('/') || !message.from || message.from.is_bot) return;
  // Команды и привязка работают только в личном чате, чтобы уведомления не попали в группу.
  if (message.chat.id !== message.from.id) return;
  const chatId = String(message.chat.id);
  const telegramId = String(message.from.id);
  const username = message.from.username;
  const firstName = message.from.first_name;
  const parsed = parseBotCommand(message.text);
  if (!parsed) return;
  const { command, payload } = parsed;
  if (command === 'start' && payload.startsWith('link_')) {
    try {
      const result = await internal<{ ok: boolean; code?: string }>('link', {
        token: payload.slice('link_'.length),
        telegramId,
        chatId,
        username,
        firstName,
      });
      if (result.ok)
        await reply(
          chatId,
          'Telegram привязан к MintyFlow. Откройте приложение и включите уведомления в разделе «Telegram-уведомления».',
        );
      else if (result.code === 'taken')
        await reply(chatId, 'Этот Telegram уже привязан к другому аккаунту MintyFlow.', false);
      else
        await reply(
          chatId,
          'Ссылка для привязки устарела или уже использована. Создайте новую в настройках MintyFlow.',
          false,
        );
    } catch (error) {
      log('Ошибка привязки', error);
      await reply(chatId, 'Не удалось привязать Telegram. Попробуйте ещё раз позже.', false);
    }
    return;
  }
  if (command === 'start' && payload.startsWith('login_')) {
    const token = payload.slice('login_'.length);
    if (!validMessageLoginToken(token)) {
      await reply(chatId, 'Ссылка для входа устарела. Запросите новую в браузере.', false);
      return;
    }
    try {
      const status = await internal<{ linked: boolean; label?: string | null }>('status', { telegramId });
      if (!status.linked) {
        await reply(
          chatId,
          'Telegram ещё не привязан к аккаунту MintyFlow. Войдите в приложение по email и паролю и привяжите Telegram в настройках — или создайте аккаунт в приложении через Telegram.',
        );
        return;
      }
      await telegram('sendMessage', {
        chat_id: chatId,
        text: `Запрос на вход в MintyFlow${status.label ? ` для аккаунта ${status.label}` : ''}.\nЕсли вы входите в приложение из браузера, подтвердите вход кнопкой ниже. Никому не пересылайте это сообщение: подтверждение впустит аккаунт этого Telegram в браузер.`,
        reply_markup: {
          inline_keyboard: [[{ text: 'Подтвердить вход', callback_data: `login:${token}` }]],
        },
      });
    } catch (error) {
      log('Ошибка входа', error);
      await reply(chatId, 'Не удалось подтвердить вход. Попробуйте ещё раз позже.', false);
    }
    return;
  }
  if (command === 'start' && payload.startsWith('invite_')) {
    const token = payload.slice('invite_'.length);
    const url = botUsername ? `https://t.me/${botUsername}?startapp=invite_${token}` : '';
    if (url) {
      try {
        await telegram('sendMessage', {
          chat_id: chatId,
          text: 'Откройте приглашение в MintyFlow. Если вы ещё не в аккаунте, приложение предложит создать его через Telegram.',
          reply_markup: {
            inline_keyboard: [[{ text: 'Открыть приглашение', url }]],
          },
        });
      } catch (error) {
        log('Не удалось отправить приглашение', error);
        await reply(chatId, 'Откройте приглашение в MintyFlow по ссылке от владельца портфеля.');
      }
    } else {
      await reply(chatId, 'Откройте приглашение в MintyFlow по ссылке от владельца портфеля.');
    }
    return;
  }
  if (command === 'settings') {
    await reply(
      chatId,
      'Настройки уведомлений находятся в приложении MintyFlow: откройте профиль → «Telegram-уведомления».',
    );
    return;
  }
  if (command === 'start') {
    try {
      const status = await internal<{ linked: boolean; notificationsEnabled?: boolean }>('status', { telegramId });
      if (status.linked) {
        await reply(
          chatId,
          `MintyFlow привязан к этому Telegram. Уведомления ${status.notificationsEnabled ? 'включены' : 'выключены'}. Настроить события и портфели можно в приложении: профиль → «Telegram-уведомления».`,
        );
      } else {
        await reply(
          chatId,
          'Откройте MintyFlow. Войдите по email и паролю или создайте аккаунт через Telegram, затем привяжите Telegram в профиле → «Telegram-уведомления».',
        );
      }
    } catch (error) {
      log('Ошибка приветствия', error);
      await reply(chatId, 'Откройте MintyFlow, чтобы продолжить.');
    }
    return;
  }
  if (command === 'help') {
    await reply(
      chatId,
      'Бот MintyFlow присылает напоминания о платежах, просрочках, кассовых разрывах и кредитных счетах. Настройки — в приложении: профиль → «Telegram-уведомления».',
    );
  }
}

async function handleCallback(update: TelegramUpdate) {
  const query = update.callback_query;
  if (!query?.message || !query.from || query.from.is_bot || !query.data) return;
  if (query.message.chat.id !== query.from.id) return;
  const token = callbackLoginToken(query.data);
  if (token === null) return;
  const chatId = String(query.message.chat.id);
  const telegramId = String(query.from.id);
  let text = 'Не удалось подтвердить вход. Попробуйте ещё раз позже.';
  let toast = 'Ошибка';
  if (!validCallbackLoginToken(token)) {
    text = 'Ссылка для входа устарела. Запросите новую в браузере.';
    toast = 'Ссылка устарела';
  } else {
    try {
      const result = await internal<{ ok: boolean; code?: string }>('login/confirm', { token, telegramId });
      if (result.ok) {
        text = 'Вход подтверждён. Вернитесь в браузер.';
        toast = 'Готово';
      } else if (result.code === 'not_linked') {
        text = 'Этот Telegram ещё не привязан к аккаунту MintyFlow.';
        toast = 'Не привязан';
      } else {
        text = 'Ссылка для входа устарела. Запросите новую в браузере.';
        toast = 'Ссылка устарела';
      }
    } catch (error) {
      log('Ошибка входа', error);
    }
  }
  try {
    await telegram('answerCallbackQuery', { callback_query_id: query.id, text: toast });
  } catch (error) {
    log('Не удалось ответить на нажатие кнопки', error);
  }
  try {
    await telegram('editMessageText', {
      chat_id: chatId,
      message_id: query.message.message_id,
      text,
    });
  } catch (error) {
    log('Не удалось обновить сообщение подтверждения', error);
  }
}

function loadOffset() {
  try {
    return existsSync(stateFile) ? Number(readFileSync(stateFile, 'utf8').trim()) || 0 : 0;
  } catch {
    return 0;
  }
}

function saveOffset(offset: number) {
  try {
    if (!existsSync(dirname(stateFile))) mkdirSync(dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, String(offset));
  } catch {
    // Смещение не критично для работы длинного опроса.
  }
}

async function setupBot() {
  const me = await telegram<{ id: number; username: string }>('getMe');
  botUsername = me.username;
  await internal('identity', { username: me.username, botId: String(me.id) });
  try {
    await telegram('setMyCommands', {
      commands: [
        { command: 'start', description: 'Открыть MintyFlow и привязать Telegram' },
        { command: 'settings', description: 'Где настроить уведомления' },
        { command: 'help', description: 'Что присылает бот' },
      ],
    });
  } catch (error) {
    log('Не удалось установить команды', error);
  }
  if (webAppUrl.startsWith('https://')) {
    try {
      await telegram('setChatMenuButton', {
        menu_button: { type: 'web_app', text: 'MintyFlow', web_app: { url: webAppUrl } },
      });
    } catch (error) {
      log('Не удалось установить кнопку Web App', error);
    }
  }
  log(`Бот @${me.username} запущен`);
}

async function deliverOnce() {
  try {
    const result = await internal<{ messages: { id: string; chatId: string; text: string }[] }>('poll', {
      limit: 25,
    });
    for (const message of result.messages) {
      try {
        const replyMarkup = openButton();
        await telegram('sendMessage', {
          chat_id: message.chatId,
          text: message.text,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
        await internal('result', { id: message.id, ok: true });
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Telegram API error';
        log('Ошибка отправки', error);
        try {
          await internal('result', {
            id: message.id,
            ok: false,
            error: detail,
            permanent: permanentTelegramError(error),
          });
        } catch (reportError) {
          log('Не удалось сообщить результат отправки', reportError);
        }
      }
    }
    return result.messages.length;
  } catch (error) {
    log('Ошибка опроса очереди', error);
    return 0;
  }
}

let delivering = false;
async function deliverLoop() {
  if (delivering) return;
  delivering = true;
  try {
    for (let batch = 0; batch < 10 && !stopped; batch++) {
      if (!(await deliverOnce())) break;
    }
  } finally {
    delivering = false;
  }
}

async function main() {
  if (!botToken()) {
    log('Токен Telegram не задан (TELEGRAM_BOT_TOKEN_FILE или TELEGRAM_BOT_TOKEN). Бот не запущен.');
    return;
  }
  try {
    await setupBot();
  } catch (error) {
    log('Не удалось запустить бота', error);
    process.exitCode = 1;
    return;
  }
  let offset = loadOffset();
  const stop = () => {
    stopped = true;
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  const timer = setInterval(
    () => void deliverLoop(),
    Number.isFinite(pollInterval) && pollInterval >= 1000 ? pollInterval : 15_000,
  );
  void deliverLoop();

  while (!stopped) {
    try {
      const updates = await telegram<TelegramUpdate[]>('getUpdates', {
        offset,
        timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      });
      for (const update of updates) {
        offset = update.update_id + 1;
        if (update.callback_query) await handleCallback(update);
        else await handleMessage(update);
      }
      if (updates.length) saveOffset(offset);
    } catch (error) {
      if (!stopped) {
        log('Ошибка getUpdates', error);
        await sleep(3000);
      }
    }
  }
  clearInterval(timer);
  log('Бот остановлен');
}

void main();
