import type { NotificationSchedule } from './contracts';
import { createContext, type RefObject } from 'react';
import type { Preference } from './notification-preferences';
// Черновик живёт в памяти экземпляра Access, включая временный экран без связи.
export type NotificationDraft = {
  userId: string;
  portfolioId: string;
  draft: Preference[];
  schedule: NotificationSchedule;
  version: number;
  conflict: boolean;
};
export const NotificationDraftContext = createContext<{
  cache: RefObject<NotificationDraft | null>;
  userId: string;
} | null>(null);
