import { useEffect, useId, useMemo, useRef, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { accountsRu } from './accounts-ru';
import { ItemIcon } from './icon-picker';
import { ru } from './ru';
import { Button, Icon } from './ui';
import './accounts-root.css';

export type AccountsRootRole = 'OWNER' | 'MANAGER' | 'VIEWER';

export type AccountsRootPortfolio = {
  id: string;
  name: string;
  role: AccountsRootRole;
  archived: boolean;
  icon?: string | null | undefined;
  color?: string | null | undefined;
};

export type AccountsRootFocus = { target: 'heading' } | { target: 'portfolio'; portfolioId: string };

export type AccountsRootProps = {
  portfolios: readonly AccountsRootPortfolio[];
  onNavigate?: ((href: string) => void) | undefined;
  canCreate?: boolean | undefined;
  onCreate?: (() => void) | undefined;
  basket?: ReactNode;
  basketCount?: number | undefined;
  onOpenBasket?: (() => void) | undefined;
  focus?: AccountsRootFocus | undefined;
  focusKey?: string | number | undefined;
  className?: string | undefined;
};

export type SpaClickEvent = {
  button: number;
  defaultPrevented: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
};

export type SpaLinkAttributes = {
  target?: string | undefined;
  download?: boolean | undefined;
};

export function isPlainSpaClick(event: SpaClickEvent, link: SpaLinkAttributes = {}): boolean {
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

export function arrangeAccountsRootPortfolios(
  portfolios: readonly AccountsRootPortfolio[],
): AccountsRootPortfolio[] {
  const active = portfolios.filter((portfolio) => !portfolio.archived);
  const archived = portfolios.filter((portfolio) => portfolio.archived);
  return [...active, ...archived];
}

export function resolveAccountsRootFocusTarget(
  portfolios: readonly AccountsRootPortfolio[],
  focus?: AccountsRootFocus,
): AccountsRootFocus {
  if (focus?.target === 'portfolio' && portfolios.some((portfolio) => portfolio.id === focus.portfolioId)) {
    return { target: 'portfolio', portfolioId: focus.portfolioId };
  }
  return { target: 'heading' };
}

export function AccountsRoot({
  portfolios,
  onNavigate,
  canCreate = true,
  onCreate,
  basket,
  basketCount = 0,
  onOpenBasket,
  focus,
  focusKey,
  className,
}: AccountsRootProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rows = useRef(new Map<string, HTMLAnchorElement>());
  const headingId = useId();
  const ordered = useMemo(() => arrangeAccountsRootPortfolios(portfolios), [portfolios]);
  const appliedFocus = useRef<string | null>(null);
  const focusSignature = `${focusKey ?? ''}:${focus?.target === 'portfolio' ? focus.portfolioId : 'heading'}`;
  const showCreate = canCreate && onCreate !== undefined;
  const showBasketButton = basket === undefined && basketCount > 0 && onOpenBasket !== undefined;
  const hasPortfolios = ordered.length > 0;

  useEffect(() => {
    if (appliedFocus.current === focusSignature) return;
    appliedFocus.current = focusSignature;
    const target = resolveAccountsRootFocusTarget(ordered, focus);
    if (target.target === 'portfolio') {
      const row = rows.current.get(target.portfolioId);
      if (row?.isConnected) {
        row.focus({ preventScroll: true });
        return;
      }
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [focus, focusSignature, ordered]);

  function follow(event: ReactMouseEvent<HTMLAnchorElement>, href: string) {
    if (!onNavigate) return;
    if (
      !isPlainSpaClick(event, {
        target: event.currentTarget.target,
        download: event.currentTarget.hasAttribute('download'),
      })
    ) {
      return;
    }
    event.preventDefault();
    onNavigate(href);
  }

  const createButton = showCreate ? (
    <Button variant="primary" icon={<Icon name="plus" />} onClick={onCreate}>
      {accountsRu.newPortfolio}
    </Button>
  ) : null;
  const hasActions = (showCreate && hasPortfolios) || basket !== undefined || showBasketButton;

  return (
    <section className={['accounts-root', className].filter(Boolean).join(' ')} aria-labelledby={headingId}>
      <header className="accounts-root-head">
        <h1 id={headingId} ref={headingRef} tabIndex={-1}>
          {ru.portfoliosSection}
        </h1>
        {hasActions && (
          <div className="accounts-root-actions" role="group" aria-label={ru.entityActions}>
            {basket}
            {showBasketButton && (
              <Button variant="secondary" onClick={onOpenBasket}>
                {ru.trash} ({basketCount})
              </Button>
            )}
            {hasPortfolios && createButton}
          </div>
        )}
      </header>
      {hasPortfolios ? (
        <ul className="accounts-root-list" aria-label={accountsRu.accountsRoot.listLabel}>
          {ordered.map((portfolio) => {
            const href = `/accounts/${portfolio.id}`;
            return (
              <li key={portfolio.id}>
                <a
                  ref={(node) => {
                    if (node) rows.current.set(portfolio.id, node);
                    else rows.current.delete(portfolio.id);
                  }}
                  className="accounts-root-row"
                  href={href}
                  onClick={(event) => follow(event, href)}
                >
                  <span className="accounts-root-row-icon">
                    <ItemIcon item={portfolio} />
                  </span>
                  <span className="accounts-root-row-text">
                    <span className="accounts-root-row-name">{portfolio.name}</span>
                    <span className="accounts-root-row-meta">
                      <span className="accounts-root-role">{ru.roles[portfolio.role]}</span>
                      {portfolio.archived && (
                        <span className="badge accounts-root-archived">{ru.archivedPortfolio}</span>
                      )}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="accounts-root-empty">
          <h2>{ru.empty}</h2>
          <p>{accountsRu.accountsRoot.emptyHint}</p>
          {createButton}
        </div>
      )}
    </section>
  );
}
