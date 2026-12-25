import { describe, expect, test } from 'vitest';
import {
  callbackLoginToken,
  parseBotCommand,
  validCallbackLoginToken,
  validMessageLoginToken,
} from '../../src/bot/commands.js';

describe('Telegram bot command parsing', () => {
  const token = 'a'.repeat(43);

  test('parses commands, bot suffix and a single payload', () => {
    expect(parseBotCommand('/start')).toEqual({ command: 'start', payload: '' });
    expect(parseBotCommand('  /start link_abc  ')).toEqual({ command: 'start', payload: 'link_abc' });
    expect(parseBotCommand('/start@mintyflow_bot login_' + token)).toEqual({
      command: 'start',
      payload: 'login_' + token,
    });
    expect(parseBotCommand('/help@mintyflow_bot')).toEqual({ command: 'help', payload: '' });
    expect(parseBotCommand('/start link_abc ignored')).toEqual({ command: 'start', payload: 'link_abc' });
  });

  test('rejects non-commands and malformed commands', () => {
    expect(parseBotCommand('')).toBeNull();
    expect(parseBotCommand('привет')).toBeNull();
    expect(parseBotCommand('/')).toBeNull();
    expect(parseBotCommand('/ start')).toBeNull();
    expect(parseBotCommand('/start@')).toBeNull();
  });

  test('extracts and validates login tokens for messages and callback buttons', () => {
    expect(callbackLoginToken('login:' + token)).toBe(token);
    expect(callbackLoginToken('link:' + token)).toBeNull();
    expect(callbackLoginToken('login:')).toBe('');

    expect(validMessageLoginToken(token)).toBe(true);
    expect(validMessageLoginToken('short')).toBe(false);
    expect(validMessageLoginToken('a'.repeat(59))).toBe(false);
    expect(validMessageLoginToken('bad/token')).toBe(false);

    expect(validCallbackLoginToken(token)).toBe(true);
    expect(validCallbackLoginToken('a'.repeat(100))).toBe(true);
    expect(validCallbackLoginToken('a'.repeat(101))).toBe(false);
    expect(validCallbackLoginToken('')).toBe(false);
  });
});
