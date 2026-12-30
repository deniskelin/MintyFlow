type Signal = { type: 'update'; version: string } | { type: 'copy'; userId: string; ok: boolean };
const listeners = new Set<(signal: Signal) => void>();

export function signalSystem(signal: Signal) {
  for (const listener of listeners) listener(signal);
}

export function subscribeSystem(listener: (signal: Signal) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
