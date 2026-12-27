import { createContext, useContext, useLayoutEffect, useState, type ComponentProps } from 'react';
import { Dialog } from './finance';

export const AccountFormContext = createContext<((busy: boolean) => void) | null>(null);

// Общие формы открываются отдельно из обзора и встраиваются в страницу настроек.
export function AccountForm(props: ComponentProps<typeof Dialog>) {
  const inline = useContext(AccountFormContext);
  if (!inline) return <Dialog {...props} />;
  return <>{props.children}</>;
}

export function useAccountBusy() {
  const [busy, setBusy] = useState(false);
  const notify = useContext(AccountFormContext);
  useLayoutEffect(() => {
    if (!busy || !notify) return;
    notify(true);
    return () => notify(false);
  }, [busy, notify]);
  return [busy, setBusy] as const;
}
