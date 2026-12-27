import { Layers } from 'lucide-react';
import { ItemIcon } from './icon-picker';
import { useEffect, useState } from 'react';
import {
  Icon,
  Navigation,
  ThemeToggle,
  settingsIcon,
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
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const activePortfolios = data?.portfolios.filter((p) => !p.archived) ?? [];
  const scopeSummary = data
    ? data.allSelected
      ? ru.allPortfolios
      : `${ru.selectedPortfolios} · ${data.selection.length} / ${activePortfolios.length}`
    : '';
  const portfolio = data
    ? (data.portfolios.find((p) => portfolioPressed(p.id)) ??
      data.portfolios.find((p) => data.selection.includes(p.id)) ??
      data.portfolios[0])
    : undefined;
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
      {data && (
        <section className="portfolio-panel sheet" aria-label={operationsRu.portfolios}>
          <h2>{operationsRu.portfolios}</h2>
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
        <ThemeToggle />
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
