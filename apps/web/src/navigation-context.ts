import { createContext, useContext, useEffect } from 'react';
export type Destination =
  | 'calendarNotice'
  | 'calendar'
  | 'loans'
  | 'newLoan'
  | 'newAccount'
  | 'series'
  | 'history'
  | 'scenarios'
  | 'goals'
  | 'envelopes'
  | 'categories'
  | 'exchange'
  | 'security'
  | 'telegram'
  | 'members'
  | 'plan'
  | 'credit'
  | 'capital'
  | 'settings';
export type SidebarPages = {
  overview: () => void;
  operations: () => void;
  forecast: () => void;
  accounts: () => void;
  analytics: () => void;
};
export const NavigationContext = createContext<{
  open: (target: Destination, id: string) => void;
  navigate: (href: string) => void;
  settingsAvailable: boolean;
  demo?: boolean | undefined;
  pending: Destination | undefined;
  complete: () => void;
} | null>(null);

export function useNavigation() {
  const value = useContext(NavigationContext);
  if (!value) throw new Error('NavigationContext');
  return value;
}

// A menu entry may mount its destination on a different screen. Consume the request once there.
export function useDestination(target: Destination, activate: () => void) {
  const { pending, complete } = useNavigation();
  useEffect(() => {
    if (pending === target) {
      complete();
      activate();
    }
  }, [pending, target, complete, activate]);
}
