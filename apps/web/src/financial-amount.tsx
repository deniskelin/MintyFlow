import type { NotificationCard } from './contracts';
import { rubles } from './finance';
import { settingsRu } from './settings-ru';
export function FinancialAmount({ card }: { card: NotificationCard }) {
  const { signal, remaining } = card;
  const t = settingsRu.notifications;
  const amount = (value: string) =>
    signal && signal.currency !== 'RUB' ? rubles(value, false) + ' ' + signal.currency : rubles(value);
  const current = signal?.balance ?? remaining;
  const parts = [
    signal?.threshold && signal.threshold + '%',
    current !== undefined && amount(current),
    signal?.overspent && signal.overspent !== '0' && t.overspent + ' ' + amount(signal.overspent),
    signal?.previousDate && t.before + ' ' + signal.previousDate,
    signal?.previousAmount && t.before + ' ' + amount(signal.previousAmount),
  ].filter(Boolean);
  return parts.length ? <strong>{parts.join(' · ')}</strong> : null;
}
