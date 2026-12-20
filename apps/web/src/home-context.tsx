import { createContext, useContext } from 'react';
import type { useHome } from './dashboard';
export const HomeContext = createContext<ReturnType<typeof useHome> | null>(null);
export function useHomeContext() {
  const home = useContext(HomeContext);
  if (!home) throw new Error('HomeContext');
  return home;
}
