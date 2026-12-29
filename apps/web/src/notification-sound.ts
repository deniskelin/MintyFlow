import type { Card } from './notification-feed';

export const levels = ['info', 'normal', 'important', 'critical'] as const;
const key = (userId: string) => 'mintyflow.sound.' + userId;
export function soundLevel(userId: string) {
  try {
    return levels.find((level) => level === localStorage.getItem(key(userId)));
  } catch {
    return undefined;
  }
}
export function saveSound(userId: string, value: string) {
  if (value) localStorage.setItem(key(userId), value);
  else localStorage.removeItem(key(userId));
}
export async function play() {
  const context = new AudioContext();
  try {
    if (context.state !== 'running')
      await Promise.race([context.resume(), new Promise<void>((resolve) => setTimeout(resolve, 500))]);
    if (context.state !== 'running' || document.hidden || !document.hasFocus()) throw new Error();
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.connect(gain).connect(context.destination);
    const now = context.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    tone.start();
    tone.stop(now + 0.23);
    await new Promise<void>((resolve) => {
      tone.onended = () => resolve();
    });
  } finally {
    await context.close();
  }
}
export async function soundGroup(userId: string, cards: Card[], emit = play) {
  const minimum = soundLevel(userId);
  if (!minimum || !navigator.locks || document.hidden || !document.hasFocus()) return;
  const eligible = cards.filter((c) => levels.indexOf(c.importance) >= levels.indexOf(minimum));
  if (!eligible.length) return;
  const storage = key(userId) + '.seen';
  // В хранилище попадают только отпечатки стадий, общие для вкладок этого браузера.
  const ids = await Promise.all(
    eligible.map(async (c) => {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(c.id + c.type + c.importance));
      return Array.from(new Uint8Array(bytes).slice(0, 16)).join('-');
    }),
  );
  await navigator.locks.request(storage, async () => {
    if (document.hidden || !document.hasFocus() || soundLevel(userId) !== minimum) return;
    const seen = (localStorage.getItem(storage) ?? '').split(',');
    if (ids.every((id) => seen.includes(id))) return;
    localStorage.setItem(storage, [...new Set([...ids, ...seen])].slice(0, 500).join(','));
    await emit();
  });
}
