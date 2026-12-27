import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';

export type AccountGuard = RefObject<(() => boolean | Promise<boolean>) | null>;
export const AccountLeaveContext = createContext<{
  guard: AccountGuard;
  setSection: (section: string | undefined) => void;
} | null>(null);

export function useAccountLeaveGuard(canLeave: () => boolean | Promise<boolean>, activeSection?: string) {
  const page = useContext(AccountLeaveContext);
  useLayoutEffect(() => {
    if (!page) return;
    page.guard.current = canLeave;
    return () => {
      page.guard.current = null;
    };
  }, [page, canLeave]);
  useLayoutEffect(() => {
    page?.setSection(activeSection);
  }, [page, activeSection]);
}
