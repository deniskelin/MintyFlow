import { useCallback, useState } from 'react';
import { readPeriod, type PeriodRange } from './period';

const keyFor = (viewerId: string) => 'mintyflow-working-period-1-' + viewerId;

export function useWorkingPeriod(viewerId: string) {
  const key = keyFor(viewerId);
  const [period, setPeriod] = useState<PeriodRange | null>(() => {
    try {
      return readPeriod(JSON.parse(localStorage.getItem(key) ?? 'null'));
    } catch {
      return null;
    }
  });
  const applyPeriod = useCallback(
    (next: PeriodRange) => {
      const value = readPeriod(next);
      if (!value) return;
      setPeriod(value);
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* Хранилище браузера отключено. */
      }
    },
    [key],
  );
  const resetPeriod = useCallback(() => {
    setPeriod(null);
    try {
      localStorage.removeItem(key);
    } catch {
      /* Хранилище браузера отключено. */
    }
  }, [key]);
  return { period, applyPeriod, resetPeriod };
}
