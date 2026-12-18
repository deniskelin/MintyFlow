export type ParsedCommand = { command: string; payload: string };

export function parseBotCommand(text: string): ParsedCommand | null {
  const match = /^\/([A-Za-z0-9_]+)(?:@[A-Za-z0-9_]+)?(?=\s|$)(?:\s+(\S+))?/.exec(text.trim());
  if (!match) return null;
  return { command: match[1]!, payload: match[2] ?? '' };
}

export function callbackLoginToken(data: string) {
  return data.startsWith('login:') ? data.slice('login:'.length) : null;
}

export function validCallbackLoginToken(token: string) {
  return /^[A-Za-z0-9_-]{20,100}$/.test(token);
}

export function validMessageLoginToken(token: string) {
  return /^[A-Za-z0-9_-]{20,58}$/.test(token);
}
