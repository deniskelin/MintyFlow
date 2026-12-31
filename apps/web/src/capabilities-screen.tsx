import { useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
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
  type CapabilityLink,
  type Shortcut,
} from './navigation';
import { AppearanceSwitcher } from './appearance';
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
  const nav = useNavigation();
  const [message, setMessage] = useState('');
  const selector = useRef<HTMLSelectElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const selected = selectedId ? portfolios.find((item) => item.id === selectedId) : undefined;
  const writable = !!selected && !selected.archived && selected.role !== 'VIEWER';
  const compact = useCompactNavigation();
  const [quick, setQuick] = useState(false);
  const baseAvailable = (key: CapabilityLink) =>
    key === 'members' || key === 'security' || key === 'telegram'
      ? !nav.demo && nav.settingsAvailable
      : key === 'settings'
        ? nav.settingsAvailable
        : key === 'newPortfolio'
          ? !offline
          : key === 'newLoan' || key === 'newAccount'
            ? writable
            : true;
  const available = (key: Shortcut) =>
    key === 'create'
      ? !!addOperation
      : compact && (isCapabilitySection(key) || key === 'settings')
        ? false
        : baseAvailable(key);
  const pickerAvailable = (scope: 'desktop' | 'mobile') => (key: CapabilityLink) =>
    scope === 'mobile' && (isCapabilitySection(key) || key === 'settings') ? false : baseAvailable(key);
  const shortcuts = (scope: 'desktop' | 'mobile') => (
    <ShortcutList
      scope={scope}
      showSettings={scope === 'mobile' && compact}
      open={openKey}
      create={addOperation && (() => setQuick(true))}
      settings={nav.settingsAvailable}
      available={pickerAvailable(scope)}
    />
  );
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
  function openKey(key: Shortcut) {
    setMessage('');
    if (key === 'create') {
      if (addOperation) setQuick(true);
      return;
    }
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
  function item(key: Shortcut) {
    const label = capabilityLabels[key];
    const href = key === 'create' ? undefined : migrateLink(key);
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
      </div>
    );
  }
  return (
    <section className="sheet capabilities" aria-labelledby="capabilities-title">
      <h1 id="capabilities-title" tabIndex={-1} ref={heading}>
        {compact ? navRu.more : navRu.all}
      </h1>
      <div className="navigation-menu">
        <section className="menu-editor" aria-labelledby="capabilities-menu">
          <h2 id="capabilities-menu">{ru.capabilities.menu}</h2>
          <div className="menu-editor-columns">
            {shortcuts('desktop')}
            {shortcuts('mobile')}
          </div>
        </section>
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
        {quick && addOperation && <QuickMenu close={() => setQuick(false)} add={addOperation} />}
        <div className="navigation-actions">
          <AppearanceSwitcher />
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
