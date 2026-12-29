import { useSyncExternalStore } from 'react';

let enabled: boolean | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function iconColorReferencesEnabled() {
  return enabled !== false;
}

export function setIconColorReferencesEnabled(value: boolean | undefined) {
  const next = value === true;
  if (enabled === next) return;
  enabled = next;
  for (const listener of listeners) listener();
}

export function useIconColorReferencesEnabled() {
  return useSyncExternalStore(subscribe, iconColorReferencesEnabled, iconColorReferencesEnabled);
}
