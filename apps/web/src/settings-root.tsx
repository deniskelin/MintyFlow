import { useEffect, useId, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronRight } from 'lucide-react';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import './settings-root.css';

export type SettingsRootSection = {
  key: string;
  label: string;
  href?: string | undefined;
};

export type SettingsRootFocus = { target: 'heading' } | { target: 'section'; key: string };

export type SettingsRootProps = {
  sections: readonly SettingsRootSection[];
  onNavigate?: ((href: string) => void) | undefined;
  focus?: SettingsRootFocus | undefined;
  focusKey?: string | number | undefined;
  backHref?: string | null | undefined;
  className?: string | undefined;
};

export type SettingsRootClickEvent = {
  button: number;
  defaultPrevented: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
};

export type SettingsRootLinkAttributes = {
  target?: string | undefined;
  download?: boolean | undefined;
};

export function isPlainSettingsSpaClick(
  event: SettingsRootClickEvent,
  link: SettingsRootLinkAttributes = {},
): boolean {
  return (
    event.button === 0 &&
    !event.defaultPrevented &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    (!link.target || link.target === '_self') &&
    !link.download
  );
}

export function settingsSectionHref(section: SettingsRootSection): string {
  return section.href ?? `/settings/${section.key}`;
}

export function resolveSettingsRootFocusTarget(
  sections: readonly SettingsRootSection[],
  focus?: SettingsRootFocus,
): SettingsRootFocus {
  if (focus?.target === 'section' && sections.some((section) => section.key === focus.key)) {
    return { target: 'section', key: focus.key };
  }
  return { target: 'heading' };
}

export function SettingsRoot({
  sections,
  onNavigate,
  focus,
  focusKey,
  backHref = '/',
  className,
}: SettingsRootProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rows = useRef(new Map<string, HTMLAnchorElement>());
  const headingId = useId();
  const appliedFocus = useRef<string | null>(null);
  const focusSignature = `${focusKey ?? ''}:${focus?.target === 'section' ? focus.key : 'heading'}`;

  useEffect(() => {
    if (appliedFocus.current === focusSignature) return;
    appliedFocus.current = focusSignature;
    const target = resolveSettingsRootFocusTarget(sections, focus);
    if (target.target === 'section') {
      const row = rows.current.get(target.key);
      if (row?.isConnected) {
        row.focus({ preventScroll: true });
        return;
      }
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [focus, focusSignature, sections]);

  function follow(event: ReactMouseEvent<HTMLAnchorElement>, href: string) {
    if (!onNavigate) return;
    if (
      !isPlainSettingsSpaClick(event, {
        target: event.currentTarget.target,
        download: event.currentTarget.hasAttribute('download'),
      })
    ) {
      return;
    }
    event.preventDefault();
    onNavigate(href);
  }

  return (
    <section className={['settings-root', className].filter(Boolean).join(' ')} aria-labelledby={headingId}>
      <header className="settings-root-head">
        <h1 id={headingId} ref={headingRef} tabIndex={-1}>
          {ru.settingsTitle}
        </h1>
        {backHref !== null && (
          <a className="settings-root-back" href={backHref} onClick={(event) => follow(event, backHref)}>
            {settingsRu.settingsRoot.backToWorkspace}
          </a>
        )}
      </header>
      <nav className="settings-root-nav" aria-label={settingsRu.settingsSectionsNav}>
        <ul className="settings-root-list">
          {sections.map((section) => {
            const href = settingsSectionHref(section);
            return (
              <li key={section.key}>
                <a
                  ref={(node) => {
                    if (node) rows.current.set(section.key, node);
                    else rows.current.delete(section.key);
                  }}
                  className="settings-root-link"
                  href={href}
                  onClick={(event) => follow(event, href)}
                >
                  <span>{section.label}</span>
                  <ChevronRight aria-hidden="true" size={18} />
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </section>
  );
}
