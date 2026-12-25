import { describe, expect, test } from 'vitest';
import { detectDevice } from '../../src/device-info.js';

const agents = {
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  windowsEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipadDesktopSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidYandex:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 YaBrowser/24.12.0.0 Mobile Safari/537.36',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1',
  telegramDesktop: 'TelegramDesktop/5.8.3 (Windows; 10)',
  telegramWebApp:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Telegram-Android/11.3',
};

describe('device platform and browser detection', () => {
  test('detects desktop platforms and browsers', () => {
    expect(detectDevice(agents.windowsChrome)).toEqual({ platform: 'Windows', browser: 'Chrome' });
    expect(detectDevice(agents.windowsEdge)).toEqual({ platform: 'Windows', browser: 'Edge' });
    expect(detectDevice(agents.macSafari)).toEqual({ platform: 'macOS', browser: 'Safari' });
    expect(detectDevice(agents.linuxFirefox)).toEqual({ platform: 'Linux', browser: 'Firefox' });
    expect(detectDevice(agents.telegramDesktop)).toEqual({ platform: 'Telegram', browser: 'Telegram' });
  });

  test('detects phones, tablets and their browsers', () => {
    expect(detectDevice(agents.iphoneSafari)).toEqual({ platform: 'iPhone', browser: 'Safari' });
    expect(detectDevice(agents.iphoneChrome)).toEqual({ platform: 'iPhone', browser: 'Chrome' });
    expect(detectDevice(agents.ipadDesktopSafari)).toEqual({ platform: 'iPad', browser: 'Safari' });
    expect(detectDevice(agents.androidChrome)).toEqual({ platform: 'Android', browser: 'Chrome' });
    expect(detectDevice(agents.androidYandex)).toEqual({ platform: 'Android', browser: 'Yandex' });
    expect(detectDevice(agents.telegramWebApp)).toEqual({ platform: 'Android', browser: 'Telegram' });
  });

  test('falls back to Other for unknown and empty user agents', () => {
    expect(detectDevice(undefined)).toEqual({ platform: 'Other', browser: 'Other' });
    expect(detectDevice('')).toEqual({ platform: 'Other', browser: 'Other' });
    expect(detectDevice('curl/8.0')).toEqual({ platform: 'PC', browser: 'Other' });
  });
});
