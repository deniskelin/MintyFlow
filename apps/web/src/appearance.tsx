import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { paletteIdSchema, type PaletteId, type Preferences } from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';
import { dashboardRu as text } from './dashboard-ru';
import { useHomeContext } from './home-context';
import { defaultAppearance, readStoredAppearance, themes, useAppearance, type StoredAppearance } from './theme';
import './appearance.css';

type ThemeMode = NonNullable<Preferences['theme']>;
const themeModes: readonly ThemeMode[] = ['system', 'light', 'dark'];

const themeIcons: Record<ThemeMode, string> = {
  system: 'M4 5h16v11H4Zm4 15h8M12 16v4',
  light:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-6v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4',
  dark: 'M21 12.8A8.5 8.5 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z',
};

function AppearanceIcon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

export function ThemeSlider({
  value,
  onChange,
  compact = false,
}: {
  value: ThemeMode;
  onChange: (mode: ThemeMode) => void;
  compact?: boolean;
}) {
  const name = useId();
  const index = Math.max(0, themeModes.indexOf(value));
  return (
    <fieldset
      className={'theme-slider' + (compact ? ' is-compact' : '')}
      style={{ '--theme-index': index } as CSSProperties}
    >
      <legend className={compact ? 'visually-hidden' : undefined}>{text.homeTheme}</legend>
      <div className="theme-slider-track">
        <span className="theme-slider-thumb" aria-hidden="true" />
        {themeModes.map((id) => (
          <label key={id} title={text.themes[id]}>
            <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} />
            <span className="theme-slider-icon">
              <AppearanceIcon path={themeIcons[id]} />
            </span>
            <span className={compact ? 'visually-hidden' : 'theme-slider-label'}>{text.themes[id]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function PaletteOptions({
  value,
  onChange,
  name,
}: {
  value: PaletteId;
  onChange: (palette: PaletteId) => void;
  name: string;
}) {
  return (
    <div className="palette-options">
      {paletteIdSchema.options.map((id) => (
        <label key={id}>
          <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} />
          <span
            className="palette-swatch"
            aria-hidden="true"
            style={{
              background:
                'linear-gradient(120deg, ' + themes[id].light.action + ' 50%, ' + themes[id].dark.action + ' 50%)',
            }}
          />
          {text.palettes[id]}
        </label>
      ))}
    </div>
  );
}

export function PalettePicker({ value, onChange }: { value: PaletteId; onChange: (palette: PaletteId) => void }) {
  const name = useId();
  return (
    <fieldset className="palette-picker">
      <legend>{text.palette}</legend>
      <PaletteOptions value={value} onChange={onChange} name={name} />
    </fieldset>
  );
}

type PopoverPosition = {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
};

export function PaletteMenu({ value, onChange }: { value: PaletteId; onChange: (palette: PaletteId) => void }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<PopoverPosition>();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const name = useId();

  function place() {
    const trigger = button.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 8;
    const gap = 6;
    const width = Math.min(340, window.innerWidth - margin * 2);
    let left = rect.right - width;
    if (left < margin) left = rect.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    const below = window.innerHeight - rect.bottom - gap - margin;
    const above = rect.top - gap - margin;
    const openAbove = below < Math.min(260, above) && above > below;
    const maxHeight = Math.max(80, Math.min(420, openAbove ? above : below));
    setPosition(
      openAbove
        ? { left, width, bottom: window.innerHeight - rect.top + gap, maxHeight }
        : { left, width, top: rect.bottom + gap, maxHeight },
    );
  }

  useLayoutEffect(() => {
    if (open) place();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLInputElement>('.palette-picker input:checked')?.focus();
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  return (
    <div className="palette-menu" ref={root}>
      <button
        ref={button}
        type="button"
        className="palette-menu-button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${text.palette}: ${text.palettes[value]}`}
        title={`${text.palette}: ${text.palettes[value]}`}
        onClick={() => setOpen((current) => !current)}
      >
        <span
          className="palette-menu-swatch"
          aria-hidden="true"
          style={{
            background:
              'linear-gradient(120deg, ' +
              themes[value].light.action +
              ' 50%, ' +
              themes[value].dark.action +
              ' 50%)',
          }}
        />
        <span className="palette-menu-label" aria-hidden="true">
          {text.palette}
        </span>
      </button>
      {open && (
        <div
          className="palette-popover"
          id={panelId}
          style={
            position
              ? {
                  left: position.left,
                  top: position.top,
                  bottom: position.bottom,
                  width: position.width,
                  maxHeight: position.maxHeight,
                }
              : { visibility: 'hidden' }
          }
        >
          <fieldset className="palette-picker">
            <legend>{text.palette}</legend>
            <PaletteOptions value={value} name={name} onChange={onChange} />
          </fieldset>
        </div>
      )}
    </div>
  );
}

export function AppearanceSwitcher({ className }: { className?: string }) {
  const { preferences, patchPreferences } = useHomeContext();
  return (
    <div className={className ? `appearance-switcher ${className}` : 'appearance-switcher'}>
      <ThemeSlider
        compact
        value={preferences.theme ?? 'system'}
        onChange={(theme) => patchPreferences({ theme })}
      />
      <PaletteMenu
        value={preferences.paletteId ?? 'mint'}
        onChange={(paletteId) => patchPreferences({ paletteId })}
      />
    </div>
  );
}

// Оформление входа хранится на устройстве: приоритет у последнего выбора на этом экране.
export function AuthAppearance() {
  const [appearance, setAppearance] = useState<StoredAppearance>(() => readStoredAppearance() ?? defaultAppearance);
  useAppearance(appearance.mode, appearance.palette);
  return (
    <div className="auth-appearance appearance-switcher">
      <ThemeSlider
        compact
        value={appearance.mode}
        onChange={(mode) => setAppearance((current) => ({ ...current, mode }))}
      />
      <PaletteMenu
        value={appearance.palette}
        onChange={(palette) => setAppearance((current) => ({ ...current, palette }))}
      />
    </div>
  );
}

export function Appearance() {
  const { preferences, patchPreferences } = useHomeContext();
  const compactHint = useId();
  return (
    <div className="appearance-controls">
      <ThemeSlider value={preferences.theme ?? 'system'} onChange={(theme) => patchPreferences({ theme })} />
      <PalettePicker
        value={preferences.paletteId ?? 'mint'}
        onChange={(paletteId) => patchPreferences({ paletteId })}
      />
      <label className="setting-toggle">
        <span className="setting-toggle-copy">
          <span className="setting-toggle-title">{accountsRu.accountList.compact}</span>
          <span className="setting-toggle-hint" id={compactHint}>
            {accountsRu.accountList.compactHint}
          </span>
        </span>
        <input
          type="checkbox"
          aria-label={accountsRu.accountList.compact}
          aria-describedby={compactHint}
          checked={!!preferences.compactAccounts}
          onChange={(event) => patchPreferences({ compactAccounts: event.target.checked })}
        />
        <span className="setting-toggle-switch" aria-hidden="true" />
      </label>
    </div>
  );
}
