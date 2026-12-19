import { useEffect, useRef, type ReactNode } from 'react';
import { ru } from './ru';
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
