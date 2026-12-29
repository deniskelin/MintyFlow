import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ru } from './ru';
import { Icon } from './ui';

export type DialogSize = 'sm' | 'md' | 'lg' | 'drawer';
export type DialogMobile = 'center' | 'sheet' | 'full';

export const appearancePickerSelector =
  '.icon-swatches, .icon-palette-control, .icon-color-panel, .portfolio-picker';

export function isAppearancePickerTarget(target: EventTarget | null): boolean {
  if (!target || !('closest' in target)) return false;
  const closest = (target as { closest?: unknown }).closest;
  if (typeof closest !== 'function') return false;
  return (
    (closest as (this: EventTarget, selector: string) => unknown).call(target, appearancePickerSelector) !== null
  );
}

export function isFormDirty(fieldsChanged: boolean, appearanceChanged: boolean): boolean {
  return fieldsChanged || appearanceChanged;
}

export function requestDialogClose(dirty: boolean, onConfirm: () => void, onClose: () => void): void {
  if (dirty) onConfirm();
  else onClose();
}

export function Dialog({
  children,
  close,
  onRequestClose,
  size = 'sm',
  mobile = 'center',
  title,
  description,
  hideClose = false,
  className = '',
  initialFocus,
  returnFocus,
}: {
  children: ReactNode;
  close: () => void;
  onRequestClose?: (() => void) | undefined;
  size?: DialogSize;
  mobile?: DialogMobile;
  title?: ReactNode;
  description?: ReactNode;
  hideClose?: boolean;
  className?: string;
  initialFocus?: string;
  returnFocus?: HTMLElement | null | undefined;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const opener =
      returnFocus && returnFocus.isConnected
        ? returnFocus
        : document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : null;
    dialog.showModal();
    if (!dialog.hasAttribute('aria-labelledby') && !dialog.hasAttribute('aria-label')) {
      const heading = dialog.querySelector<HTMLElement>('h1, h2');
      if (heading) {
        if (!heading.id) heading.id = `${titleId}-title`;
        dialog.setAttribute('aria-labelledby', heading.id);
      }
    }
    (
      (initialFocus ? dialog.querySelector<HTMLElement>(initialFocus) : null) ??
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
      if (!dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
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
  const requestClose = onRequestClose ?? close;
  const classes = ['dialog', `dialog-${size}`, mobile === 'center' ? '' : `dialog-mobile-${mobile}`, className]
    .filter(Boolean)
    .join(' ');
  return (
    <dialog
      ref={ref}
      className={classes}
      aria-labelledby={title !== undefined ? titleId : undefined}
      aria-describedby={description !== undefined ? descriptionId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
    >
      {title !== undefined ? (
        <div className="dialog-header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description !== undefined && <p id={descriptionId}>{description}</p>}
          </div>
          {!hideClose && (
            <button
              type="button"
              className="plain dismiss dialog-close"
              aria-label={ru.close}
              onClick={requestClose}
            >
              <Icon name="close" />
            </button>
          )}
        </div>
      ) : (
        !hideClose && (
          <button type="button" className="plain dismiss dialog-close" aria-label={ru.close} onClick={requestClose}>
            <Icon name="close" />
          </button>
        )
      )}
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
