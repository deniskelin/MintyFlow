import { useEffect, useState, type ReactNode } from 'react';
import { Appearance } from './appearance';
import { ItemIcon, iconLabel } from './icon-picker';
import { clearRecentIcons, readRecentIcons, type RecentIconsReadResult } from './recent-icons';
import { settingsRu } from './settings-ru';
import { Button } from './ui';
import './visualization-settings.css';

const text = settingsRu.visualization;

type HistoryState =
  | { status: 'loading' }
  | { status: 'empty'; cleared: boolean }
  | { status: 'valid'; icons: readonly string[] }
  | { status: 'corrupted' }
  | { status: 'read-error' }
  | { status: 'clearing' }
  | { status: 'clear-error' };

function fromReadResult(result: RecentIconsReadResult): HistoryState {
  switch (result.status) {
    case 'empty':
      return { status: 'empty', cleared: false };
    case 'valid':
      return { status: 'valid', icons: result.icons };
    case 'corrupted':
      return { status: 'corrupted' };
    case 'error':
      return { status: 'read-error' };
  }
}

export function VisualizationSettings() {
  const [history, setHistory] = useState<HistoryState>({ status: 'loading' });
  const [readAttempt, setReadAttempt] = useState(0);

  useEffect(() => {
    setHistory(fromReadResult(readRecentIcons()));
  }, [readAttempt]);

  useEffect(() => {
    if (history.status !== 'clearing') return;
    setHistory(clearRecentIcons().ok ? { status: 'empty', cleared: true } : { status: 'clear-error' });
  }, [history.status]);

  function retryRead() {
    setHistory({ status: 'loading' });
    setReadAttempt((attempt) => attempt + 1);
  }

  function clearHistory() {
    setHistory({ status: 'clearing' });
  }

  let content: ReactNode;
  switch (history.status) {
    case 'loading':
      content = <p role="status">{text.loading}</p>;
      break;
    case 'clearing':
      content = <p role="status">{text.clearing}</p>;
      break;
    case 'empty':
      content = (
        <>
          {history.cleared && <p role="status">{text.cleared}</p>}
          <p>{text.empty}</p>
          <Button variant="secondary" disabled>
            {text.clear}
          </Button>
        </>
      );
      break;
    case 'valid':
      content = (
        <>
          <ul className="visualization-recent-list" aria-label={text.recentIcons}>
            {history.icons.map((id) => {
              const label = iconLabel(id);
              return (
                <li key={id} className="visualization-recent-item">
                  <span className="visualization-recent-glyph">
                    <ItemIcon item={{ icon: id, color: 'currentColor' }} />
                  </span>
                  <span className="visualization-recent-label">{label}</span>
                </li>
              );
            })}
          </ul>
          <Button variant="secondary" onClick={clearHistory}>
            {text.clear}
          </Button>
        </>
      );
      break;
    case 'corrupted':
      content = (
        <>
          <p role="alert">{text.corrupted}</p>
          <div className="visualization-actions">
            <Button variant="secondary" onClick={retryRead}>
              {text.retryRead}
            </Button>
            <Button variant="secondary" onClick={clearHistory}>
              {text.clear}
            </Button>
          </div>
        </>
      );
      break;
    case 'read-error':
      content = (
        <>
          <p role="alert">{text.readError}</p>
          <Button variant="secondary" onClick={retryRead}>
            {text.retryRead}
          </Button>
        </>
      );
      break;
    case 'clear-error':
      content = (
        <>
          <p role="alert">{text.clearError}</p>
          <Button variant="secondary" onClick={clearHistory}>
            {text.retryClear}
          </Button>
        </>
      );
      break;
  }

  return (
    <section className="settings-visualization" aria-labelledby="visualization-title">
      <h2 id="visualization-title" className="settings-section-title" tabIndex={-1}>
        {text.title}
      </h2>
      <div className="settings-pair">
        <section className="settings-pair-block" aria-labelledby="visualization-appearance-title">
          <h3 id="visualization-appearance-title" className="settings-subtitle">
            {text.appearance}
          </h3>
          <Appearance />
        </section>
        <section className="settings-pair-block" aria-labelledby="visualization-icons-title">
          <h3 id="visualization-icons-title" className="settings-subtitle">
            {text.icons}
          </h3>
          <p className="visualization-hint">{text.iconsHint}</p>
          <h4 className="visualization-recent-title">{text.recentIcons}</h4>
          {content}
        </section>
      </div>
    </section>
  );
}
