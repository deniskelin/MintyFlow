import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { AppIcon } from './app-icon';
import './screen-path.css';

/** Узел пути экрана без бренда. Подпись последнего узла по умолчанию считается текущей. */
export interface ScreenPathNode {
  key: string;
  label: string;
  href: string;
  current?: boolean;
}

/** Бренд — первая и постоянная ссылка цепочки на главную. */
export interface ScreenPathBrand {
  label: string;
  href: string;
  current?: boolean;
}

export type ScreenPathLayout = 'wide' | 'compact';

/** Обработчик обычного SPA-клика. Компонент сам отменяет стандартный переход. */
export type ScreenPathNavigate = (href: string) => void;

export interface ScreenPathProps {
  brand: ScreenPathBrand;
  /** Остальные узлы пути без бренда. На главной (`brand.current`) не показываются. */
  nodes?: readonly ScreenPathNode[];
  /** Правые действия шапки: администратор, синхронизация, профиль и т. п. */
  actions?: ReactNode;
  onNavigate?: ScreenPathNavigate;
  /** Доступное имя навигации. I1 может передать строку из словаря. */
  navLabel?: string;
  /** Уточнение доступного имени бренда: «{label} — {homeLabel}». */
  homeLabel?: string;
}

export interface ScreenPathViewport {
  matchMedia?: (query: string) => { matches: boolean };
  innerWidth?: number;
}

export interface ScreenPathClickEvent {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
  preventDefault(): void;
}

export const SCREEN_PATH_NAV_LABEL = 'Путь экрана';
export const SCREEN_PATH_HOME_LABEL = 'на главную';
export const SCREEN_PATH_COMPACT_BREAKPOINT = 720;
export const SCREEN_PATH_COMPACT_QUERY = `(max-width: ${SCREEN_PATH_COMPACT_BREAKPOINT}px)`;

export function screenPathLayoutForWidth(width: number): ScreenPathLayout {
  return width <= SCREEN_PATH_COMPACT_BREAKPOINT ? 'compact' : 'wide';
}

export function screenPathLayoutForViewport(viewport: ScreenPathViewport): ScreenPathLayout {
  if (typeof viewport.matchMedia === 'function') {
    return viewport.matchMedia(SCREEN_PATH_COMPACT_QUERY).matches ? 'compact' : 'wide';
  }
  return viewport.innerWidth === undefined ? 'wide' : screenPathLayoutForWidth(viewport.innerWidth);
}

export function shouldHandleScreenPathClick(event: ScreenPathClickEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.defaultPrevented
  );
}

export function handleScreenPathClick(
  event: ScreenPathClickEvent,
  href: string,
  onNavigate?: ScreenPathNavigate,
): void {
  if (!onNavigate || !shouldHandleScreenPathClick(event)) return;
  event.preventDefault();
  onNavigate(href);
}

function readScreenPathLayout(): ScreenPathLayout {
  if (typeof window === 'undefined') return 'wide';
  return screenPathLayoutForViewport(window);
}

function useScreenPathLayout(): ScreenPathLayout {
  const [layout, setLayout] = useState<ScreenPathLayout>(readScreenPathLayout);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const media =
      typeof window.matchMedia === 'function' ? window.matchMedia(SCREEN_PATH_COMPACT_QUERY) : undefined;
    const update = () => setLayout(screenPathLayoutForViewport(window));
    update();
    media?.addEventListener('change', update);
    window.addEventListener('resize', update);
    return () => {
      media?.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return layout;
}

export function ScreenPath({
  brand,
  nodes = [],
  actions,
  onNavigate,
  navLabel = SCREEN_PATH_NAV_LABEL,
  homeLabel = SCREEN_PATH_HOME_LABEL,
}: ScreenPathProps) {
  const layout = useScreenPathLayout();
  const visibleNodes = brand.current ? [] : nodes.filter((node) => node.href !== brand.href);
  const brandLink = (
    <a
      className="screen-path-brand"
      href={brand.href}
      aria-label={`${brand.label} — ${homeLabel}`}
      aria-current={brand.current ? 'page' : undefined}
      onClick={(event) => handleScreenPathClick(event, brand.href, onNavigate)}
    >
      <AppIcon className="screen-path-logo" width={30} height={30} />
      <span className="screen-path-brand-label">{brand.label}</span>
    </a>
  );
  const renderNode = (node: ScreenPathNode, index: number) => {
    const current = index === visibleNodes.length - 1 && node.current !== false;
    return (
      <li key={node.key} className={current ? 'screen-path-item screen-path-item-current' : 'screen-path-item'}>
        <ChevronRight
          className="screen-path-separator"
          size={18}
          strokeWidth={2}
          aria-hidden="true"
          focusable="false"
        />
        {current ? (
          <span className="screen-path-current" aria-current="page">
            <span className="screen-path-label">{node.label}</span>
          </span>
        ) : (
          <a
            className="screen-path-link"
            href={node.href}
            onClick={(event) => handleScreenPathClick(event, node.href, onNavigate)}
          >
            <span className="screen-path-label">{node.label}</span>
          </a>
        )}
      </li>
    );
  };

  if (layout === 'compact') {
    return (
      <div className="screen-path screen-path-compact" data-layout="compact">
        {brandLink}
        <div className="screen-path-actions">{actions}</div>
        {visibleNodes.length > 0 && (
          <nav className="screen-path-nav" aria-label={navLabel}>
            <ol className="screen-path-list">{visibleNodes.map(renderNode)}</ol>
          </nav>
        )}
      </div>
    );
  }

  return (
    <div className="screen-path screen-path-wide" data-layout="wide">
      <nav className="screen-path-nav" aria-label={navLabel}>
        <ol className="screen-path-list">
          <li className="screen-path-item screen-path-item-brand">{brandLink}</li>
          {visibleNodes.map(renderNode)}
        </ol>
      </nav>
      <div className="screen-path-actions">{actions}</div>
    </div>
  );
}
