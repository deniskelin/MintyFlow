import { useEffect, useRef, type ReactNode } from 'react';
import { ru } from './ru';
import { offlineFinance, offlineRuntimeSnapshot, syncOfflineCache } from './offline';
import { enqueueOfflineCommand, syncOfflineOutbox } from './offline-queue';
import type { ResponseSchema } from './api';
import type { Data } from './workspace';

export function selectionLabel(data: Data) {
  const active = data.portfolios.filter((p) => !p.archived);
  if (data.selection.length === 1) return active.find((p) => p.id === data.selection[0])?.name ?? ru.overview;
  return data.allSelected
    ? ru.allPortfolios
    : ru.selectedPortfolios + ' · ' + data.selection.length + ' / ' + active.length;
}

export function clearInvite() {
  history.replaceState(null, '', location.pathname + location.search);
  window.dispatchEvent(new Event('hashchange'));
}

export function Dialog({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    (
      dialog.querySelector<HTMLElement>('[autofocus]') ??
      dialog.querySelector<HTMLElement>('input:not([type="hidden"]):not([disabled]), textarea:not([disabled])') ??
      dialog.querySelector<HTMLElement>('select:not([disabled])') ??
      dialog.querySelector<HTMLElement>('button:not([disabled])')
    )?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const focusable = [
        ...dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener('keydown', trap);
    return () => {
      dialog.removeEventListener('keydown', trap);
      dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <button type="button" className="plain dismiss" aria-label={ru.close} onClick={close}>
        ×
      </button>
      {children}
    </dialog>
  );
}

export async function finance<T>(path: string, schema: ResponseSchema<T>, data?: object): Promise<T>;
export async function finance(path: string, schema: null, data?: object): Promise<undefined>;
export async function finance<T>(
  path: string,
  schema: ResponseSchema<T> | null,
  data?: object,
): Promise<T | undefined> {
  if (offlineRuntimeSnapshot()) {
    const result = data !== undefined ? await enqueueOfflineCommand(path, data) : await offlineFinance(path, data);
    if (result === undefined) return undefined;
    return schema ? schema.parse(result) : undefined;
  }
  const response = await fetch('/api/portfolios' + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    ...(data ? { body: JSON.stringify(data) } : {}),
    signal: AbortSignal.timeout(
      path.endsWith('/import') ||
        path.endsWith('/export') ||
        path.endsWith('/batch') ||
        path.endsWith('/calendar/move')
        ? 25000
        : 10000,
    ),
  });
  if (response.status === 409 && path.endsWith('/import')) throw new Error(ru.fileStale);
  if (response.status === 413 && path.endsWith('/import')) throw new Error(ru.fileSize);
  if (response.status === 422) {
    const error: unknown = await response.json();
    throw new Error(
      error && typeof error === 'object' && 'code' in error && error.code === 'negative'
        ? ru.negativeWarning
        : ru.negativeBlocked,
    );
  }
  if (response.status === 409 && path.endsWith('/calendar/move')) throw new Error(ru.calConflict);
  if (response.status === 409 && path.includes('/credit/')) throw new Error(ru.cardConflict);
  if (response.status === 409 && path.includes('/series/')) throw new Error(ru.seriesConflict);
  if (response.status === 409 && path.endsWith('/template')) throw new Error(ru.duplicateTemplate);
  if (response.status === 409 && path.endsWith('/operations/lifecycle')) throw new Error(ru.historyConflict);
  if (response.status === 409 && path.endsWith('/reconcile')) throw new Error(ru.reconcileConflict);
  if (response.status === 409 && path.endsWith('/archive')) throw new Error(ru.archiveConflict);
  if (response.status === 409)
    throw new Error(
      path.includes('/operations') || path.includes('/transfers')
        ? ru.opConflict
        : path === '/accept'
          ? ru.alreadyJoined
          : ru.duplicate,
    );
  if (response.status === 410) throw new Error(ru.expiredInvite);
  if (response.status === 401 && (path.includes('/members/') || path.endsWith('/lifecycle')))
    throw new Error(ru.confirmError);
  if (response.status === 429) throw new Error(ru.tooMany);
  if (response.status === 400) throw new Error(ru.badData);
  if ([401, 403, 404].includes(response.status)) throw new Error(ru.denied);
  if (!response.ok) throw new Error(ru.connectionError);
  void syncOfflineCache();
  void syncOfflineOutbox();
  if (response.status === 204) return undefined;
  const payload: unknown = await response.json();
  return schema ? schema.parse(payload) : undefined;
}

export function rubles(value: string, group = true): string {
  if (value.startsWith('-')) return (group ? '−' : '-') + rubles(value.slice(1), group);
  const digits = value.padStart(3, '0');
  const fraction = digits.slice(-2);
  const whole = digits.slice(0, -2);
  return (
    (group ? BigInt(whole).toLocaleString('ru-RU') : whole) +
    (fraction === '00' ? '' : ',' + fraction) +
    (group ? ' ₽' : '')
  );
}
export function kopecks(text: string, signed = false): string {
  if (signed && /^[−-]/.test(text.trim())) return (-BigInt(kopecks(text.trim().slice(1)))).toString();
  const parsed = /^(\d{1,16})(?:[,.](\d{1,2}))?$/.exec(text.trim().replace(/[ \u00a0\u202f]/g, ''));
  if (!parsed) throw new Error(ru.invalidMoney);
  return BigInt(parsed[1] + (parsed[2] ?? '').padEnd(2, '0')).toString();
}
