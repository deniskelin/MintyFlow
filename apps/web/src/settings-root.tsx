import { useEffect, useId, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronRight, CircleHelp, Info, Palette, type LucideIcon } from 'lucide-react';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import {
  SETTINGS_GROUPS,
  settingsRootGroups,
  settingsRootFocusKeys,
  type SettingsGroupId,
  type SettingsSectionId,
} from './settings-navigation';
import {
  settingsGroupDescription,
  settingsGroupLabel,
  settingsSectionLabel,
} from './settings-navigation-labels';
import './settings-root.css';

export type SettingsRootSection = {
  key: string;
  label: string;
  href?: string | undefined;
};

export type SettingsRootFocus = { target: 'heading' } | { target: 'section'; key: string };

export type SettingsRootProps = {
  offline?: boolean | undefined;
  sections?: readonly SettingsRootSection[] | undefined;
  onNavigate?: ((href: string) => void) | undefined;
  focus?: SettingsRootFocus | undefined;
  focusKey?: string | number | undefined;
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

export function settingsSectionHref(section: SettingsRootSection | SettingsSectionId | string): string {
  if (typeof section !== 'string' && section.href) return section.href;
  const key = typeof section === 'string' ? section : section.key;
  return `/settings/${key}`;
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

const groupIcons: Partial<Record<SettingsGroupId, LucideIcon>> = {
  appearance: Palette,
  help: CircleHelp,
  about: Info,
};

export function SettingsRoot({
  offline = false,
  sections,
  onNavigate,
  focus,
  focusKey,
  className,
}: SettingsRootProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rows = useRef(new Map<string, HTMLAnchorElement>());
  const headingId = useId();
  const appliedFocus = useRef<string | null>(null);
  const focusSignature = `${focusKey ?? ''}:${focus?.target === 'section' ? focus.key : 'heading'}`;
  const legacy = sections !== undefined;

  useEffect(() => {
    if (appliedFocus.current === focusSignature) return;
    appliedFocus.current = focusSignature;
    if (focus?.target === 'section') {
      const key = legacy
        ? resolveSettingsRootFocusTarget(sections, focus)
        : settingsRootFocusKeys(offline).includes(focus.key)
          ? focus
          : { target: 'heading' as const };
      if (key.target === 'section') {
        const row = rows.current.get(key.key);
        if (row?.isConnected) {
          row.focus({ preventScroll: true });
          return;
        }
      }
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [focus, focusKey, focusSignature, legacy, offline, sections]);

  function follow(event: ReactMouseEvent<HTMLAnchorElement>, href: string) {
    if (!onNavigate) return;
    if (
      !isPlainSettingsSpaClick(event, {
        target: event.currentTarget.target,
        download: event.currentTarget.hasAttribute('download'),
      })
    )
      return;
    event.preventDefault();
    onNavigate(href);
  }

  function anchorProps(key: string, href: string) {
    return {
      href,
      'data-settings-key': key,
      ref: (node: HTMLAnchorElement | null) => {
        if (node) rows.current.set(key, node);
        else rows.current.delete(key);
      },
      onClick: (event: ReactMouseEvent<HTMLAnchorElement>) => follow(event, href),
    };
  }

  if (legacy) {
    return (
      <section className={['settings-root', className].filter(Boolean).join(' ')} aria-labelledby={headingId}>
        <header className="settings-root-head">
          <h1 id={headingId} ref={headingRef} tabIndex={-1}>
            {ru.settingsTitle}
          </h1>
        </header>
        <nav className="settings-root-nav" aria-label={settingsRu.settingsSectionsNav}>
          <ul className="settings-root-list">
            {sections.map((section) => {
              const href = settingsSectionHref(section);
              return (
                <li key={section.key}>
                  <a className="settings-root-link" {...anchorProps(section.key, href)}>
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

  const groups = settingsRootGroups(offline);
  return (
    <section className={['settings-root', className].filter(Boolean).join(' ')} aria-labelledby={headingId}>
      <header className="settings-root-head">
        <h1 id={headingId} ref={headingRef} tabIndex={-1}>
          {ru.settingsTitle}
        </h1>
      </header>
      <div className="settings-root-grid">
        {groups.map((group) => {
          const label = settingsGroupLabel(group.id);
          const description = settingsGroupDescription(group.id);
          if (group.kind === 'group') {
            const children = group.children ?? [];
            return (
              <section
                key={group.id}
                className="settings-group-card settings-account-group"
                aria-labelledby={`${headingId}-account`}
              >
                <div className="settings-group-head">
                  <h2 id={`${headingId}-account`}>{label}</h2>
                  <p className="settings-card-description">{description}</p>
                </div>
                <nav aria-label={label}>
                  <ul className="settings-account-links">
                    {children.map((section) => {
                      const href = settingsSectionHref(section);
                      return (
                        <li key={section}>
                          <a
                            className="settings-account-link"
                            {...anchorProps(section, href)}
                          >
                            <span>{settingsSectionLabel(section)}</span>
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
          const section = group.section!;
          const href = settingsSectionHref(section);
          const GroupIcon = groupIcons[group.id];
          return (
            <a
              key={group.id}
              className="settings-root-link settings-standalone-card"
              {...anchorProps(section, href)}
            >
              {GroupIcon && <GroupIcon aria-hidden="true" className="settings-card-icon" size={22} />}
              <span className="settings-card-text">
                <strong>{label}</strong>
                <span className="settings-card-description">{description}</span>
              </span>
              <ChevronRight aria-hidden="true" className="settings-card-chevron" size={18} />
            </a>
          );
        })}
      </div>
    </section>
  );
}

export { SETTINGS_GROUPS };
