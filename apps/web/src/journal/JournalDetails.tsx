import { useEffect, useId, useRef, useState } from 'react';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { userTimezone } from '../timezone';
import { journalRu } from './journal-ru';
import { formatMetadata, journalFullDateTime, journalIsoDateTime } from './labels';
import type { JournalDetailsProps } from './types';
import './journal-details.css';

async function writeClipboard(value: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* Переходим к запасному способу копирования. */
  }
  try {
    const field = document.createElement('textarea');
    field.value = value;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    return copied;
  } catch {
    return false;
  }
}

function CopyButton({ value, label, testId }: { value: string; label: string; testId: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );

  const onClick = () => {
    void writeClipboard(value).then((ok) => {
      setState(ok ? 'copied' : 'failed');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setState('idle'), 1600);
    });
  };

  const text =
    state === 'copied'
      ? settingsRu.journalUi.copied
      : state === 'failed'
        ? settingsRu.journalUi.copyFailed
        : settingsRu.journalUi.copy;

  return (
    <button
      type="button"
      className="journal-copy-button"
      data-testid={testId}
      aria-label={
        state === 'copied'
          ? settingsRu.journalUi.copied
          : state === 'failed'
            ? settingsRu.journalUi.copyFailed
            : label
      }
      onClick={onClick}
    >
      <span className="journal-copy-icon" aria-hidden="true">
        ⧉
      </span>
      <span>{text}</span>
    </button>
  );
}

export function JournalDetails({ event, onClose }: JournalDetailsProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const inertSiblingsRef = useRef<HTMLElement[]>([]);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [showRaw, setShowRaw] = useState(false);
  const [mobile, setMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 720px)').matches : false,
  );
  const titleId = useId();
  const rawId = useId();

  useEffect(() => {
    const media = window.matchMedia('(max-width: 720px)');
    const update = () => setMobile(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!event) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setShowRaw(false);
    closeRef.current?.focus();
    const onKeyDown = (keyboardEvent: KeyboardEvent) => {
      if (keyboardEvent.key === 'Escape') {
        keyboardEvent.preventDefault();
        onCloseRef.current();
        return;
      }
      if (keyboardEvent.key !== 'Tab' || !mobile) return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
      if (!items.length) {
        keyboardEvent.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (keyboardEvent.shiftKey) {
        if (active === first || !panel.contains(active)) {
          keyboardEvent.preventDefault();
          last.focus();
        }
      } else if (active === last || !panel.contains(active)) {
        keyboardEvent.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      for (const sibling of inertSiblingsRef.current) sibling.removeAttribute('inert');
      inertSiblingsRef.current = [];
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) previous.focus();
    };
  }, [event?.id, mobile]);

  useEffect(() => {
    if (!event || !mobile) return undefined;
    const panel = panelRef.current;
    const parent = panel?.parentElement;
    if (!panel || !parent) return undefined;
    const siblings = Array.from(parent.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child !== panel,
    );
    inertSiblingsRef.current = siblings;
    for (const sibling of siblings) sibling.setAttribute('inert', '');
    return () => {
      for (const sibling of siblings) sibling.removeAttribute('inert');
      if (inertSiblingsRef.current === siblings) inertSiblingsRef.current = [];
    };
  }, [event?.id, mobile]);

  if (!event) return null;

  const timezone = userTimezone();
  const iso = journalIsoDateTime(event.occurredAt);
  const metadata = formatMetadata(event.metadata, { portfolios: event.portfolios });
  const rawPayload = JSON.stringify(event, null, 2);
  const hiddenValue = event.device.forgotten
    ? settingsRu.journalUi.hiddenForgotten
    : settingsRu.journalUi.notRecorded;

  return (
    <aside
      ref={panelRef}
      id="journal-details-panel"
      className="journal-details"
      data-testid="journal-details"
      role="dialog"
      aria-modal={mobile}
      aria-labelledby={titleId}
    >
      <div className="journal-details-head">
        <div className="journal-details-heading">
          <h2 id={titleId} className="journal-details-title">
            {event.action.label}
          </h2>
          <span className={'admin-badge admin-result-' + event.result.code.toLowerCase()}>
            {event.result.label}
          </span>
        </div>
        <button
          ref={closeRef}
          type="button"
          className="journal-details-close"
          aria-label={ru.close}
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <dl className="journal-details-dl">
        <div className="journal-details-row">
          <dt>{ru.adminPanel.dateHeading}</dt>
          <dd className="journal-details-value">
            <time className="journal-details-datetime" dateTime={event.occurredAt} title={iso || event.occurredAt}>
              {journalFullDateTime(event.occurredAt)}
            </time>
            <span className="journal-details-muted">
              {settingsRu.journalUi.timezone}: {timezone}
            </span>
            {iso && (
              <code className="journal-details-code journal-details-iso" title={settingsRu.journalUi.utc}>
                {iso}
              </code>
            )}
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{settingsRu.journalUi.eventId}</dt>
          <dd className="journal-details-inline">
            <code className="journal-details-code" title={event.id}>
              {event.id}
            </code>
            <CopyButton value={event.id} label={settingsRu.journalUi.copyEventId} testId="journal-copy-event-id" />
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.actor}</dt>
          <dd className="journal-details-value">
            <span className="journal-details-target-label">{event.actor.label}</span>
            {event.actor.id && (
              <span className="journal-details-inline journal-details-inline-wrap">
                <code className="journal-details-code journal-details-code-muted" title={event.actor.id}>
                  {event.actor.id}
                </code>
                <CopyButton value={event.actor.id} label={journalRu.copyActorId} testId="journal-copy-actor" />
              </span>
            )}
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.category}</dt>
          <dd className="journal-details-value">
            <span>{event.category.label}</span>
            <code className="journal-details-code journal-details-code-muted">{event.category.code}</code>
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{settingsRu.journalUi.actionCode}</dt>
          <dd>
            <code className="journal-details-code journal-details-code-muted">{event.action.code}</code>
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.deviceFilter}</dt>
          <dd className="journal-details-value">{event.device.label}</dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.entity}</dt>
          <dd className="journal-details-value">
            {event.target ? (
              <>
                <span className="journal-details-target-label">{event.target.label}</span>
                <span className="journal-details-muted">
                  {settingsRu.journalUi.targetType}: {event.target.type}
                </span>
                <span className="journal-details-inline journal-details-inline-wrap">
                  <span className="journal-details-muted">{settingsRu.journalUi.targetId}:</span>
                  <code className="journal-details-code" title={event.target.id}>
                    {event.target.id}
                  </code>
                  <CopyButton
                    value={event.target.id}
                    label={settingsRu.journalUi.copyTargetId}
                    testId="journal-copy-target"
                  />
                </span>
              </>
            ) : (
              <span className="journal-details-muted">{settingsRu.journalUi.noTarget}</span>
            )}
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.portfoliosIds}</dt>
          <dd className="journal-details-value">
            {event.portfolios.length > 0 ? (
              <ul className="journal-details-portfolios">
                {event.portfolios.map((portfolio) => (
                  <li key={portfolio.id} className="journal-details-portfolio">
                    <span className="journal-details-target-label">{portfolio.name}</span>
                    <code className="journal-details-code" title={portfolio.id}>
                      {portfolio.id}
                    </code>
                    <CopyButton
                      value={portfolio.id}
                      label={settingsRu.journalUi.copyPortfolioId}
                      testId={'journal-copy-portfolio-' + portfolio.id}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <span className="journal-details-muted">{settingsRu.journalUi.noPortfolios}</span>
            )}
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.ip}</dt>
          <dd className="journal-details-inline journal-details-inline-wrap">
            {event.ip ? (
              <>
                <code className="journal-details-code">{event.ip}</code>
                <CopyButton value={event.ip} label={settingsRu.journalUi.copyIp} testId="journal-copy-ip" />
              </>
            ) : (
              <span className="journal-details-muted">{hiddenValue}</span>
            )}
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>User-Agent</dt>
          <dd className="journal-details-value">
            {event.userAgent ? (
              <>
                <span className="journal-details-useragent">{event.userAgent}</span>
                <CopyButton
                  value={event.userAgent}
                  label={settingsRu.journalUi.copyUserAgent}
                  testId="journal-copy-user-agent"
                />
              </>
            ) : (
              <span className="journal-details-muted">{hiddenValue}</span>
            )}
          </dd>
        </div>
      </dl>

      <section className="journal-details-section">
        <h3>{settingsRu.journalUi.metadata}</h3>
        {metadata.length > 0 ? (
          <dl className="journal-details-metadata">
            {metadata.map((entry) => (
              <div key={entry.key} className="journal-details-row">
                <dt>{entry.label}</dt>
                <dd className="journal-details-value">{entry.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="journal-details-empty">{settingsRu.journalUi.noMetadata}</p>
        )}
      </section>

      <section className="journal-details-section">
        <h3>{settingsRu.journalUi.technical}</h3>
        <button
          type="button"
          className="journal-details-raw-toggle"
          data-testid="journal-raw-toggle"
          aria-expanded={showRaw}
          aria-controls={rawId}
          onClick={() => setShowRaw((current) => !current)}
        >
          {showRaw ? settingsRu.journalUi.hideTechnical : settingsRu.journalUi.showTechnical}
        </button>
        {showRaw && (
          <div id={rawId} className="journal-details-raw-wrap">
            <p className="journal-details-muted">{settingsRu.journalUi.rawPayload}</p>
            <pre className="journal-details-raw">{rawPayload}</pre>
          </div>
        )}
      </section>
    </aside>
  );
}
