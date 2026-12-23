import type { ReactNode } from 'react';
import { ru } from './ru';

// Keep controls mounted and submitted even when hidden. Native validation
// needs all parent sections open before it can focus the invalid field.
export function FormSection({
  title = ru.formOptions,
  actions = false,
  expanded = false,
  children,
}: {
  title?: string;
  actions?: boolean;
  expanded?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      open={expanded}
      className={actions ? 'form-section entity-actions' : 'form-section'}
      onInvalidCapture={(event) => {
        event.currentTarget.open = true;
      }}
    >
      <summary>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {actions ? <path d="M5 12h.2M12 12h.2M19 12h.2" strokeWidth="4" /> : <path d="m6 9 6 6 6-6" />}
        </svg>
        {actions ? ru.entityActions : title}
      </summary>
      {children}
    </details>
  );
}
