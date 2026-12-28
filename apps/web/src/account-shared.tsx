import type { ReactNode } from 'react';
import { accountsRu } from './accounts-ru';
import { Icon } from './ui';

export type { Account, AccountType } from './contracts';
export { today } from './timezone';

const accountAppearanceDefaults: Record<string, { icon: string; color: string }> = {
  DEBIT: { icon: 'creditCard', color: '#0284c7' },
  CASH: { icon: 'wallet', color: '#059669' },
  SAVINGS: { icon: 'piggyBank', color: '#059669' },
  DEPOSIT: { icon: 'landmark', color: '#4f46e5' },
  CREDIT: { icon: 'creditCard', color: '#d97706' },
  LOAN: { icon: 'receipt', color: '#dc2626' },
  RECEIVABLE: { icon: 'handCoins', color: '#0284c7' },
  BROKERAGE: { icon: 'chart', color: '#4f46e5' },
  OTHER: { icon: 'wallet', color: '#475569' },
};

export function accountAppearance(account: {
  base: string;
  icon?: string | null | undefined;
  color?: string | null | undefined;
}) {
  const fallback = accountAppearanceDefaults[account.base] ?? accountAppearanceDefaults.OTHER!;
  return {
    icon: account.icon ?? fallback.icon,
    color: account.color ?? fallback.color,
  };
}

export type AccountTabFocusTarget = 'tab' | 'overview-heading' | 'settings-heading';

export function accountTabFocusTarget(tab: 'overview' | 'settings', keepTabFocus: boolean): AccountTabFocusTarget {
  if (keepTabFocus) return 'tab';
  return tab === 'overview' ? 'overview-heading' : 'settings-heading';
}

export const portfolioSections = {
  credits: 'portfolio-credits',
  accounts: 'portfolio-accounts',
  categories: 'portfolio-categories',
  envelopes: 'portfolio-envelopes',
  goals: 'portfolio-goals',
  family: 'portfolio-family',
} as const;
export type PortfolioSectionKey = keyof typeof portfolioSections;

export function SectionHeader({
  id,
  title,
  level = 2,
  open,
  onToggle,
  actions,
  warning,
}: {
  id: string;
  title: string;
  level?: 2 | 3;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
  actions?: ReactNode | undefined;
  warning?: ReactNode | undefined;
}) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <div className="portfolio-section-head">
      <div className="portfolio-section-title">
        <Heading id={id + '-heading'} tabIndex={-1}>
          {title}
        </Heading>
        <div className="portfolio-section-controls">
          {actions && <div className="portfolio-section-actions">{actions}</div>}
          {onToggle && open !== undefined && (
            <button
              type="button"
              className="plain portfolio-section-toggle"
              aria-expanded={open}
              aria-controls={id + '-content'}
              aria-label={`${open ? accountsRu.collapseSection : accountsRu.expandSection} «${title}»`}
              onClick={onToggle}
            >
              <Icon name="chevronDown" />
              <span>{open ? accountsRu.collapse : accountsRu.expand}</span>
            </button>
          )}
        </div>
      </div>
      {warning}
    </div>
  );
}
