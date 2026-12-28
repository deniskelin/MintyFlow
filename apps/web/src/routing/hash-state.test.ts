import { describe, expect, test } from 'vitest';
import {
  captureTelegramHashOnce,
  extractTelegramHash,
  hasInviteHash,
  hasTelegramHash,
  initialTelegramHashCapture,
  isTelegramHashKey,
  parseHashComponents,
  removeInviteFromHash,
  stripHashKey,
  stripTelegramHash,
  telegramInitData,
  type TelegramHashCapture,
} from './hash-state';

describe('грамматика hash', () => {
  test('разбирает компоненты по & и делит key=value по первому =', () => {
    const components = parseHashComponents('#a=1&b=x=y&flag&empty=&=v');
    expect(components.map((component) => component.raw)).toEqual(['a=1', 'b=x=y', 'flag', 'empty=', '=v']);
    expect(components[0]).toMatchObject({ rawKey: 'a', rawValue: '1', decodedKey: 'a', decodedValue: '1' });
    expect(components[1]).toMatchObject({ rawKey: 'b', rawValue: 'x=y', decodedKey: 'b', decodedValue: 'x=y' });
    expect(components[2]).toMatchObject({ rawKey: null, rawValue: null, decodedKey: null, telegram: false });
    expect(components[3]).toMatchObject({ rawKey: 'empty', rawValue: '', decodedValue: '' });
    expect(components[4]).toMatchObject({ rawKey: '', rawValue: 'v', decodedKey: '' });
  });

  test('распознаёт tgWebApp* только при корректном кодировании ключа и значения', () => {
    expect(isTelegramHashKey('tgWebAppData')).toBe(true);
    expect(isTelegramHashKey('tgWebAppVersion')).toBe(true);
    expect(isTelegramHashKey('tgwebappdata')).toBe(false);
    expect(isTelegramHashKey('xtgWebAppData')).toBe(false);

    const components = parseHashComponents(
      '#tgWebAppData=x&%74gWebAppVersion=1&tgWebAppBad=%ZZ&tgWebAppData%ZZ=x&tgWebAppNoValue',
    );
    expect(components.map((component) => component.telegram)).toEqual([true, true, false, false, false]);
  });

  test('пустой hash и hash без # разбираются по правилам', () => {
    expect(parseHashComponents('')).toEqual([]);
    expect(parseHashComponents('#')).toEqual([]);
    expect(parseHashComponents('invite=token')).toHaveLength(1);
    expect(parseHashComponents('#invite=token')).toHaveLength(1);
  });
});

describe('очистка служебных ключей Telegram', () => {
  test('удаляет tgWebApp* и сохраняет invite и остальные raw-компоненты', () => {
    expect(stripTelegramHash('#invite={token}&tgWebAppData={data}&tgWebAppVersion=1')).toBe('#invite={token}');
    expect(
      stripTelegramHash(
        '#tgWebAppData=x&tgWebAppVersion=1&tgWebAppPlatform=web&tgWebAppThemeParams=%7B%7D&tgWebAppStartParam=y&invite=token&foo=bar',
      ),
    ).toBe('#invite=token&foo=bar');
  });

  test('сохраняет порядок и не перекодирует значения, включая %26 и %3D', () => {
    const hash = '#tgWebAppData=x&invite=a%26b%3Dc&other=raw+value%20x&tgWebAppVersion=1';
    expect(stripTelegramHash(hash)).toBe('#invite=a%26b%3Dc&other=raw+value%20x');
  });

  test('компоненты без =, с другим ключом и с некорректным кодированием сохраняются как есть', () => {
    const hash = '#broken&tgWebAppNoValue&tgWebAppData%ZZ=x&other=y&tgWebAppData=ok';
    expect(stripTelegramHash(hash)).toBe('#broken&tgWebAppNoValue&tgWebAppData%ZZ=x&other=y');
  });

  test('если ничего не осталось, hash без #', () => {
    expect(stripTelegramHash('#tgWebAppData=x&tgWebAppVersion=1')).toBe('');
    expect(stripTelegramHash('#')).toBe('');
    expect(stripTelegramHash('')).toBe('');
  });

  test('необязательный # на входе и добавление # при оставшихся компонентах', () => {
    expect(stripTelegramHash('invite=token&tgWebAppData=x')).toBe('#invite=token');
    expect(stripTelegramHash('tgWebAppData=x&tgWebAppVersion=1')).toBe('');
  });

  test('определяет наличие служебных ключей Telegram', () => {
    expect(hasTelegramHash('#tgWebAppData=x')).toBe(true);
    expect(hasTelegramHash('#%74gWebAppData=x')).toBe(true);
    expect(hasTelegramHash('#invite=token&foo=bar')).toBe(false);
    expect(hasTelegramHash('#tgWebAppNoValue')).toBe(false);
    expect(hasTelegramHash('#tgWebAppData%ZZ=x')).toBe(false);
  });
});

describe('захват данных Telegram Web App', () => {
  test('извлекает раскодированные параметры и исходные компоненты', () => {
    const payload = extractTelegramHash(
      '#invite=token&tgWebAppData=user%3D1%26hash%3Dabc%2Bdef&tgWebAppVersion=7.0&foo=bar',
    );
    expect(payload).not.toBeNull();
    expect(payload?.params.tgWebAppData).toBe('user=1&hash=abc+def');
    expect(payload?.params.tgWebAppVersion).toBe('7.0');
    expect(payload?.params.foo).toBeUndefined();
    expect(payload?.components.map((component) => component.raw)).toEqual([
      'tgWebAppData=user%3D1%26hash%3Dabc%2Bdef',
      'tgWebAppVersion=7.0',
    ]);
    expect(telegramInitData(payload)).toBe('user=1&hash=abc+def');
    expect(telegramInitData(null)).toBe('');
  });

  test('декодирует плюс и сохраняет повреждённое значение только в адресе', () => {
    const payload = extractTelegramHash('#tgWebAppData=a+b&tgWebAppStartParam=%E0');
    expect(payload?.params.tgWebAppData).toBe('a b');
    expect(payload?.params.tgWebAppStartParam).toBeUndefined();
    expect(stripTelegramHash('#invite=a&tgWebAppData=%ZZ&tgWebAppVersion=1')).toBe('#invite=a&tgWebAppData=%ZZ');
    expect(extractTelegramHash('#tgWebAppData=%ZZ')).toBeNull();
  });

  test('возвращает null без служебных ключей', () => {
    expect(extractTelegramHash('#invite=token&foo=bar')).toBeNull();
  });

  test('захватывает данные один раз для документа и не очищает hash', () => {
    const first = captureTelegramHashOnce(
      initialTelegramHashCapture,
      '#invite=token&tgWebAppData=x&tgWebAppVersion=1',
    );
    expect(first.fresh).toBe(true);
    expect(first.state.processed).toBe(true);
    expect(first.payload?.params.tgWebAppData).toBe('x');
    expect(initialTelegramHashCapture.processed).toBe(false);

    const second = captureTelegramHashOnce(first.state, '#tgWebAppData=y');
    expect(second.fresh).toBe(false);
    expect(second.state).toBe(first.state);
    expect(second.payload).toBe(first.payload);
    expect(second.payload?.params.tgWebAppData).toBe('x');
  });

  test('повторный вызов после захвата без Telegram не запускает обработку позже', () => {
    const first = captureTelegramHashOnce(initialTelegramHashCapture, '#invite=token');
    expect(first.fresh).toBe(false);
    expect(first.state).toEqual({ processed: true, payload: null });

    const second = captureTelegramHashOnce(first.state, '#tgWebAppData=x');
    expect(second.fresh).toBe(false);
    expect(second.payload).toBeNull();
    expect(second.state).toBe(first.state);
  });

  test('состояние захвата можно хранить в памяти и передавать между вызовами', () => {
    const state: TelegramHashCapture = initialTelegramHashCapture;
    const captured = captureTelegramHashOnce(state, '#tgWebAppData=x');
    expect(captured.state.processed).toBe(true);
    expect(captureTelegramHashOnce(captured.state, '#tgWebAppData=z').payload?.params.tgWebAppData).toBe('x');
  });
});

describe('очистка приглашения и отдельных ключей', () => {
  test('удаляет обработанное приглашение, сохраняя остальные части hash', () => {
    expect(removeInviteFromHash('#invite=token&foo=bar')).toBe('#foo=bar');
    expect(removeInviteFromHash('#foo=bar&invite=token&baz=1')).toBe('#foo=bar&baz=1');
    expect(removeInviteFromHash('#invite=token')).toBe('');
  });

  test('удаляет только приглашение с указанным токеном и раскодированное имя', () => {
    expect(removeInviteFromHash('#invite=a%26b&invite=other&foo=1', 'a&b')).toBe('#invite=other&foo=1');
    expect(removeInviteFromHash('#invite=a%26b&foo=1', 'other')).toBe('#invite=a%26b&foo=1');
    expect(removeInviteFromHash('#%69nvite=token&foo=1', 'token')).toBe('#foo=1');
    expect(removeInviteFromHash('#%69nvite=token&foo=1')).toBe('#foo=1');
  });

  test('определяет наличие приглашения', () => {
    expect(hasInviteHash('#invite=token')).toBe(true);
    expect(hasInviteHash('#%69nvite=token')).toBe(true);
    expect(hasInviteHash('#invite%ZZ=token')).toBe(false);
    expect(hasInviteHash('#foo=bar')).toBe(false);
  });

  test('stripHashKey удаляет ключ по raw или раскодированному имени', () => {
    expect(stripHashKey('#foo=1&%66oo=2&bar=3', 'foo')).toBe('#bar=3');
    expect(stripHashKey('#tgWebAppData=x&invite=token', 'invite')).toBe('#tgWebAppData=x');
  });
});
