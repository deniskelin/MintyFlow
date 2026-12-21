export const devicePlatforms = [
  'PC',
  'iPhone',
  'iPad',
  'Android',
  'Windows',
  'macOS',
  'Linux',
  'Telegram',
  'Other',
] as const;
export const deviceBrowsers = ['Chrome', 'Safari', 'Firefox', 'Edge', 'Yandex', 'Telegram', 'Other'] as const;
export type DevicePlatform = (typeof devicePlatforms)[number];
export type DeviceBrowser = (typeof deviceBrowsers)[number];

export type DetectedDevice = {
  platform: DevicePlatform;
  browser: DeviceBrowser;
};

export function detectPlatform(userAgent: string): DevicePlatform {
  if (!userAgent.trim()) return 'Other';
  if (/TelegramDesktop/i.test(userAgent)) return 'Telegram';
  if (/iPhone|iPod/i.test(userAgent)) return 'iPhone';
  if (/iPad/i.test(userAgent) || (/Macintosh/i.test(userAgent) && /Mobile/i.test(userAgent))) return 'iPad';
  if (/Android/i.test(userAgent)) return 'Android';
  if (/Windows/i.test(userAgent)) return 'Windows';
  if (/Mac OS X|Macintosh/i.test(userAgent)) return 'macOS';
  if (/Linux|X11/i.test(userAgent)) return 'Linux';
  return 'PC';
}

export function detectBrowser(userAgent: string): DeviceBrowser {
  if (!userAgent.trim()) return 'Other';
  if (/Telegram/i.test(userAgent)) return 'Telegram';
  if (/YaBrowser/i.test(userAgent)) return 'Yandex';
  if (/Edg(?:e|A|iOS)?\//i.test(userAgent)) return 'Edge';
  if (/Firefox|FxiOS/i.test(userAgent)) return 'Firefox';
  if (/Chrome|CriOS|Chromium/i.test(userAgent)) return 'Chrome';
  if (/Safari/i.test(userAgent)) return 'Safari';
  return 'Other';
}

export function detectDevice(userAgent: string | undefined): DetectedDevice {
  const value = userAgent ?? '';
  return { platform: detectPlatform(value), browser: detectBrowser(value) };
}
