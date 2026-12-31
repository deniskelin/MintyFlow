import { ChevronRight, Layers, List } from 'lucide-react';
import { selectionSummary, workspaceScope } from './workspace-scope';
import { ItemIcon } from './icon-picker';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppearanceSwitcher } from './appearance';
import { useHomeContext } from './home-context';
import {
  Icon,
  Navigation,
  actions,
  capabilityLabels,
  desktopBlockLabels,
  desktopBlockLinks,
  desktopBlockOrder,
  desktopBlocks,
  settingsIcon,
  shortcutIcon,
  type CapabilityLink,
  type NavigationPage,
  type QuickAction,
  type Section,
} from './navigation';
import { useNavigation } from './navigation-context';
import { operationsRu } from './operations-ru';
import { ru } from './ru';
import type { Data } from './workspace';

function useSidebarCollapsed() {
  const key = 'mintyflow-sidebar-collapsed';
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, collapsed ? '1' : '0');
    } catch {
      /* Хранилище браузера отключено. */
    }
  }, [collapsed]);
  return [collapsed, setCollapsed] as const;
}

export function WorkspaceSidebar({
  data,
  active,
  navigate,
  addOperation,
  combinedPressed,
  onCombined,
  portfolioPressed,
  onPortfolio,
  createPortfolio,
  bin,
  onLogout,
  compactMobile = false,
  children,
}: {
  data?: Data | undefined;
  active: NavigationPage;
  navigate: Record<Section, () => void>;
  addOperation: ((action?: QuickAction) => void) | undefined;
  combinedPressed: boolean;
  onCombined: () => void;
  portfolioPressed: (id: string) => boolean;
  onPortfolio: (id: string) => void;
  createPortfolio: React.ReactNode;
  bin: React.ReactNode;
  onLogout?: (() => void) | undefined;
  compactMobile?: boolean;
  children?: React.ReactNode;
}) {
  const nav = useNavigation();
  const { preferences } = useHomeContext();
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const panelRef = useRef<HTMLElement>(null);
  const pendingPanelFocus = useRef(false);
  const [compact, setCompact] = useState(
    () => typeof matchMedia !== 'undefined' && matchMedia('(max-width: 720px)').matches,
  );
  const scope = data && workspaceScope(data);
  const scopeSummary = scope ? selectionSummary(scope) : '';
  const portfolio = data
    ? (data.portfolios.find((p) => portfolioPressed(p.id)) ?? scope?.selected[0] ?? data.portfolios[0])
    : undefined;
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return undefined;
    const media = matchMedia('(max-width: 720px)');
    const update = () => {
      if (media.matches) {
        const element = document.activeElement;
        if (element instanceof HTMLElement && panelRef.current?.contains(element)) {
          pendingPanelFocus.current = true;
        }
      }
      setCompact(media.matches);
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const hidePortfolio = compact && (active === 'settings' || active === 'admin');
  const blocks = desktopBlocks(preferences);
  const showPortfolio = !!data && !hidePortfolio && (compact || blocks.includes('portfolio'));
  const extraBlocks = !compact && data ? desktopBlockOrder.filter((block) => blocks.includes(block)) : [];
  const keepSelection = new Set<CapabilityLink>(['plan', 'capital', 'credit', 'calendar']);
  const quickActions: QuickAction[] = ['EXPENSE', 'INCOME', 'transfer'];
  useLayoutEffect(() => {
    if (!hidePortfolio) {
      pendingPanelFocus.current = false;
      return;
    }
    if (!pendingPanelFocus.current) return;
    pendingPanelFocus.current = false;
    const target = document.querySelector<HTMLElement>(
      '#workspace-content h1, #workspace-content .settings-section-title, #workspace-content .admin-page h1',
    );
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, [hidePortfolio]);
  return (
    <div
      className={'workspace-sidebar' + (collapsed ? ' collapsed' : '') + (compactMobile ? ' compact-mobile' : '')}
    >
      <Navigation
        active={active}
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
        open={navigate}
        portfolio={portfolio}
        add={addOperation}
        onLogout={onLogout}
      />
      {showPortfolio && data && (
        <section ref={panelRef} className="portfolio-panel sheet" aria-label={operationsRu.portfolios}>
          <h2>
            <button
              type="button"
              className="portfolio-panel-title"
              aria-label={`${ru.portfoliosSection}: ${ru.portfoliosOpenList}`}
              aria-current={active === 'accounts' ? 'page' : undefined}
              title={ru.portfoliosOpenList}
              onClick={navigate.accounts}
            >
              <List aria-hidden="true" size={16} className="portfolio-panel-title-icon" />
              <span className="portfolio-panel-title-label">{ru.portfoliosSection}</span>
              <ChevronRight aria-hidden="true" size={16} className="portfolio-panel-title-chevron" />
            </button>
          </h2>
          <div className="choices">
            <button
              type="button"
              className="plain"
              title={operationsRu.portfolioOverview}
              aria-pressed={combinedPressed}
              onClick={onCombined}
            >
              <Layers aria-hidden="true" size={18} className="portfolio-icon" color="var(--accent)" />
              <span>{operationsRu.portfolioOverview}</span>
              <small>{scopeSummary}</small>
            </button>
            {data.portfolios.map((item) => (
              <button
                key={item.id}
                type="button"
                className="plain"
                title={item.name}
                aria-pressed={portfolioPressed(item.id)}
                onClick={() => onPortfolio(item.id)}
              >
                <ItemIcon item={item} />
                <span>{item.name}</span>
                <small>{item.archived ? ru.archivedPortfolio : ru.roles[item.role]}</small>
              </button>
            ))}
          </div>
          {createPortfolio}
          {bin}
        </section>
      )}
      {extraBlocks.map((block) => {
        if (block === 'portfolio') return null;
        if (block === 'quickActions') {
          if (!addOperation) return null;
          return (
            <section key={block} className="sidebar-block" aria-label={desktopBlockLabels[block]}>
              <h2>{desktopBlockLabels[block]}</h2>
              {quickActions.map((action) => (
                <button
                  key={action}
                  type="button"
                  className="plain"
                  title={actions[action]}
                  aria-label={actions[action]}
                  onClick={() => addOperation(action)}
                >
                  <Icon path={shortcutIcon('create')} />
                  <span>{actions[action]}</span>
                </button>
              ))}
            </section>
          );
        }
        const links = desktopBlockLinks[block];
        if (!links?.length) return null;
        return (
          <section key={block} className="sidebar-block" aria-label={desktopBlockLabels[block]}>
            <h2>{desktopBlockLabels[block]}</h2>
            {links.map((key) => (
              <button
                key={key}
                type="button"
                className="plain"
                title={capabilityLabels[key]}
                aria-label={capabilityLabels[key]}
                onClick={() => nav.open(key, keepSelection.has(key) ? '' : (portfolio?.id ?? ''))}
              >
                <Icon path={shortcutIcon(key)} />
                <span>{capabilityLabels[key]}</span>
              </button>
            ))}
          </section>
        );
      })}
      <div className="shell-actions">
        {nav.settingsAvailable && (
          <button
            type="button"
            className="plain shell-settings"
            aria-label={ru.settingsTitle}
            title={ru.settingsTitle}
            aria-current={active === 'settings' ? 'page' : undefined}
            onClick={() => nav.open('settings', portfolio?.id ?? '')}
          >
            <Icon path={settingsIcon} />
            <span>{ru.settingsTitle}</span>
          </button>
        )}
        <AppearanceSwitcher className="shell-appearance" />
        {onLogout && (
          <button
            type="button"
            className="plain shell-logout"
            aria-label={ru.logout}
            title={ru.logout}
            onClick={onLogout}
          >
            <Icon path="M10 17l-5-5 5-5M5 12h12" />
            <span>{ru.logout}</span>
          </button>
        )}
      </div>
      {children}
    </div>
  );
}
