import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'icon';
export type ButtonSize = 'sm' | 'md' | 'lg';

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  children?: ReactNode;
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  type = 'button',
  ...props
}: ButtonProps) {
  const classes = ['button', `button-${variant}`, `button-${size}`, loading ? 'is-loading' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      {...props}
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading ? (
        <span className="button-spinner" aria-hidden="true" />
      ) : icon ? (
        <span className="button-glyph" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children !== undefined && <span className="button-label">{children}</span>}
    </button>
  );
}

export const iconPaths = {
  calendar: 'M3 5h18v16H3ZM3 10h18M7 3v4M17 3v4',
  check: 'm5 12 4.5 4.5L19 7',
  chevronDown: 'm6 9 6 6 6-6',
  close: 'M6 6l12 12M18 6 6 18',
  edit: 'm4 20 4.5-1 10-10-3.5-3.5-10 10ZM14 6l4 4',
  eye: 'M2 12Q12-4 22 12Q12 28 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  eyeOff: 'M2 2l20 20M2 12q4-6 10-8M22 12q-4 6-10 8M9.5 9.5a3 3 0 0 0 5 3',
  info: 'M12 11v6M12 7h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  landmark: 'M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M12 3 3 8h18Z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M20 11a8 8 0 0 0-14-3L4 10M4 4v6h6M4 13a8 8 0 0 0 14 3l2-2M20 20v-6h-6',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.5-4.5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  warning: 'M12 3 2.5 20h19ZM12 9v5M12 17h.01',
} as const;

export type IconName = keyof typeof iconPaths;

export function Icon({
  name,
  size = 20,
  strokeWidth = 1.8,
  className = '',
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className || undefined}
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}

export type CheckboxFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label: ReactNode;
  description?: ReactNode;
  className?: string;
};

export function CheckboxField({ label, description, className = '', ...props }: CheckboxFieldProps) {
  return (
    <label className={['check-field', className].filter(Boolean).join(' ')}>
      <input {...props} type="checkbox" />
      <span className="check-field-text">
        <span>{label}</span>
        {description !== undefined && <small>{description}</small>}
      </span>
    </label>
  );
}
