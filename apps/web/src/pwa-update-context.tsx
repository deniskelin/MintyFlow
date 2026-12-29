import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { accountsRu } from './accounts-ru';
import { useConfirm } from './confirm';
import type { PwaUpdater, PwaUpdateSnapshot } from './pwa-update';
import { useAppRouter } from './routing/app-router';

export type PwaUpdateContextValue = {
  readonly updater: PwaUpdater | null;
  readonly snapshot: PwaUpdateSnapshot | null;
};

const PwaUpdateContext = createContext<PwaUpdateContextValue | null>(null);

export function PwaUpdateProvider({ children }: { children?: ReactNode }) {
  const router = useAppRouter();
  const confirm = useConfirm();
  const dirtyRef = useRef(router.dirty);
  dirtyRef.current = router.dirty;
  const updaterRef = useRef<PwaUpdater | null>(null);
  const [value, setValue] = useState<PwaUpdateContextValue>({ updater: null, snapshot: null });

  useEffect(() => {
    let active = true;
    void import('./pwa-update')
      .then(({ createPwaUpdater }) => {
        if (!active) return;
        const updater = createPwaUpdater({
          confirmDirty: async () => {
            if (!dirtyRef.current) return true;
            return confirm({
              title: accountsRu.settingsPage.unsavedTitle,
              message: accountsRu.settingsPage.confirmLoss,
              confirmLabel: accountsRu.settingsPage.leave,
              cancelLabel: accountsRu.settingsPage.stay,
            });
          },
        });
        updaterRef.current = updater;
        const unsubscribe = updater.subscribe((snapshot) => {
          if (active) setValue({ updater, snapshot });
        });
        setValue({ updater, snapshot: updater.getSnapshot() });
        void updater.reconcileAfterReload();
        if (!active) {
          unsubscribe();
          updater.dispose();
          updaterRef.current = null;
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      updaterRef.current?.dispose();
      updaterRef.current = null;
    };
  }, [confirm]);

  return <PwaUpdateContext value={value}>{children}</PwaUpdateContext>;
}

export function usePwaUpdate(): PwaUpdateContextValue {
  const context = useContext(PwaUpdateContext);
  if (!context) throw new Error('usePwaUpdate must be used inside PwaUpdateProvider');
  return context;
}
