import { useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useHomeContext } from './home-context';
import { navRu } from './navigation.ru';
import { useNavigation, type SidebarPages } from './navigation-context';
import { ru } from './ru';
import {
  useCompactNavigation,
  QuickMenu,
  type QuickAction,
  capabilityGroups,
  capabilityLabels,
  isCapabilitySection,
  portfolioLinks,
  ThemeToggle,
  type CapabilityLink,
} from './navigation';
import type { Portfolio } from './workspace';

import { ShortcutList } from './shortcut-list';

function isPlainLinkClick(event: ReactMouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.defaultPrevented &&
    (!event.currentTarget.target || event.currentTarget.target === '_self')
  );
}

export function CapabilitiesScreen({
  addOperation,
  portfolios,
  selectedId,
  routes,
  onSelectPortfolio,
  onLogout,
  offline = false,
}: {
  addOperation: ((action: QuickAction) => void) | undefined;
  portfolios: readonly Portfolio[];
  selectedId?: string | undefined;
  routes: SidebarPages;
  onSelectPortfolio: (id: string) => void;
  onLogout?: (() => void) | undefined;
  offline?: boolean | undefined;
}) {
  const { preferences, patchPreferences } = useHomeContext();
  const nav = useNavigation();
  const [message, setMessage] = useState('');
  const selector = useRef<HTMLSelectElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const selected = selectedId ? portfolios.find((item) => item.id === selectedId) : undefined;
  const writable = !!selected && !selected.archived && selected.role !== 'VIEWER';
  const favorites = preferences.favorites ?? [];
  const compact = useCompactNavigation();
  const [quick, setQuick] = useState(false);
  const shortcuts = (
    <ShortcutList
      compact={compact}
      open={openKey}
      create={addOperation && (() => setQuick(true))}
      settings={nav.settingsAvailable}
    />
  );
  const available = (key: CapabilityLink) =>
    compact && (isCapabilitySection(key) || key === 'settings')
      ? false
      : key === 'settings' || key === 'security' || key === 'telegram'
        ? nav.settingsAvailable
        : key === 'newPortfolio'
          ? !offline
          : key === 'newLoan' || key === 'newAccount'
            ? writable
            : true;
  const items = capabilityGroups.flatMap(([, list]) => list).filter(available);
  const pinned = items.filter((key) => favorites.includes(key));
  function requirePortfolio() {
    setMessage(ru.capabilities.needPortfolio);
    selector.current?.focus();
  }
  function migrateLink(key: CapabilityLink): string | undefined {
    if (key === 'newPortfolio') return '/accounts/new';
    if ((key === 'newAccount' || key === 'newLoan') && selected) {
      return `/accounts/${selected.id}/new${key === 'newLoan' ? '?base=LOAN' : ''}`;
    }
    return undefined;
  }
  function openKey(key: CapabilityLink) {
    setMessage('');
    if (isCapabilitySection(key)) {
      routes[key]();
      return;
    }
    if (key === 'newPortfolio') {
      nav.navigate('/accounts/new');
      return;
    }
    if (key === 'newAccount' || key === 'newLoan') {
      if (!selected) return requirePortfolio();
      nav.navigate(migrateLink(key)!);
      return;
    }
    if (portfolioLinks.has(key) && !selected) return requirePortfolio();
    const keepSelection = new Set<CapabilityLink>(['plan', 'capital', 'credit', 'calendar']);
    nav.open(key, keepSelection.has(key) ? '' : (selected?.id ?? ''));
  }
  function followLink(event: ReactMouseEvent<HTMLAnchorElement>, href: string) {
    if (!isPlainLinkClick(event)) return;
    event.preventDefault();
    setMessage('');
    nav.navigate(href);
  }
  function item(key: CapabilityLink, pin = true) {
    const label = capabilityLabels[key];
    const isPinned = favorites.includes(key);
    const href = migrateLink(key);
    const control = href ? (
      <a className="plain" href={href} onClick={(event) => followLink(event, href)}>
        {label}
      </a>
    ) : (
      <button type="button" className="plain" onClick={() => openKey(key)}>
        {label}
      </button>
    );
    return (
      <div className="navigation-link" key={key}>
        {control}
        {pin && (
          <button
            type="button"
            className="plain"
            aria-label={(isPinned ? navRu.unpin : navRu.pin) + label}
            aria-pressed={isPinned}
            onClick={() =>
              patchPreferences({
                favorites: isPinned ? favorites.filter((item) => item !== key) : [...favorites, key],
              })
            }
          >
            {isPinned ? '★' : '☆'}
          </button>
        )}
      </div>
    );
  }
  return (
    <section className="sheet capabilities" aria-labelledby="capabilities-title">
      <h1 id="capabilities-title" tabIndex={-1} ref={heading}>
        {compact ? navRu.more : navRu.all}
      </h1>
      <div className="navigation-menu">
        {compact && <div className="navigation-groups">{shortcuts}</div>}
        <label>
          {ru.capabilities.portfolio}
          <select
            ref={selector}
            value={selected?.id ?? ''}
            onChange={(event) => {
              setMessage('');
              onSelectPortfolio(event.target.value);
            }}
          >
            <option value="">{ru.capabilities.choosePortfolio}</option>
            {portfolios
              .filter((item) => !item.archived)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
        </label>
        {message && (
          <p role="status" className="error">
            {message}
          </p>
        )}
        {pinned.length > 0 && (
          <section aria-labelledby="capabilities-pinned">
            <h2 id="capabilities-pinned">{navRu.pinned}</h2>
            <div className="pinned-links">{pinned.map((key) => item(key, false))}</div>
          </section>
        )}
        <div className="navigation-groups">
          {capabilityGroups.map(([group, list]) => {
            const visible = list.filter(available);
            if (!visible.length) return null;
            return (
              <section key={group} aria-label={group}>
                <h2>{group}</h2>
                {visible.map((key) => item(key))}
              </section>
            );
          })}
        </div>
        {!compact && shortcuts}
        {quick && addOperation && <QuickMenu close={() => setQuick(false)} add={addOperation} />}
        <div className="navigation-actions">
          <ThemeToggle />
          {onLogout && (
            <button type="button" className="plain" onClick={onLogout}>
              {ru.logout}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
