import { createContext, type RefObject } from 'react';
import type { Preference } from './notification-preferences';
// Черновик живёт в памяти экземпляра Access, включая временный экран без связи.
export type NotificationDraft = { userId: string; portfolioId: string; draft: Preference[]; version: number };
export const NotificationDraftContext = createContext<{
  cache: RefObject<NotificationDraft | null>;
  userId: string;
} | null>(null);
