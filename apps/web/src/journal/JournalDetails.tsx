import { useEffect, useId, useRef, useState } from 'react';
import { ru } from '../ru';
import { userTimezone } from '../timezone';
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
    state === 'copied' ? ru.journalUi.copied : state === 'failed' ? ru.journalUi.copyFailed : ru.journalUi.copy;

  return (
    <button
      type="button"
      className="journal-copy-button"
      data-testid={testId}
      aria-label={state === 'copied' ? ru.journalUi.copied : state === 'failed' ? ru.journalUi.copyFailed : label}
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
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [showRaw, setShowRaw] = useState(false);
  const titleId = useId();
  const rawId = useId();

  useEffect(() => {
    if (!event) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setShowRaw(false);
    closeRef.current?.focus();
    const onKeyDown = (keyboardEvent: KeyboardEvent) => {
      if (keyboardEvent.key !== 'Escape') return;
      keyboardEvent.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) previous.focus();
    };
  }, [event?.id]);

  if (!event) return null;

  const timezone = userTimezone();
  const iso = journalIsoDateTime(event.occurredAt);
  const metadata = formatMetadata(event.metadata, { portfolios: event.portfolios });
  const rawPayload = JSON.stringify(event, null, 2);
  const hiddenValue = event.device.forgotten ? ru.journalUi.hiddenForgotten : ru.journalUi.notRecorded;

  return (
    <aside
      className="journal-details"
      data-testid="journal-details"
      role="dialog"
      aria-modal="false"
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
              {ru.journalUi.timezone}: {timezone}
            </span>
            {iso && (
              <code className="journal-details-code journal-details-iso" title={ru.journalUi.utc}>
                {iso}
              </code>
            )}
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.journalUi.eventId}</dt>
          <dd className="journal-details-inline">
            <code className="journal-details-code" title={event.id}>
              {event.id}
            </code>
            <CopyButton value={event.id} label={ru.journalUi.copyEventId} testId="journal-copy-event-id" />
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.actor}</dt>
          <dd>{event.actor.label}</dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.category}</dt>
          <dd className="journal-details-value">
            <span>{event.category.label}</span>
            <code className="journal-details-code journal-details-code-muted">{event.category.code}</code>
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.journalUi.actionCode}</dt>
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
                  {ru.journalUi.targetType}: {event.target.type}
                </span>
                <span className="journal-details-inline journal-details-inline-wrap">
                  <span className="journal-details-muted">{ru.journalUi.targetId}:</span>
                  <code className="journal-details-code" title={event.target.id}>
                    {event.target.id}
                  </code>
                  <CopyButton
                    value={event.target.id}
                    label={ru.journalUi.copyTargetId}
                    testId="journal-copy-target"
                  />
                </span>
              </>
            ) : (
              <span className="journal-details-muted">{ru.journalUi.noTarget}</span>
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
                      label={ru.journalUi.copyPortfolioId}
                      testId={'journal-copy-portfolio-' + portfolio.id}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <span className="journal-details-muted">{ru.journalUi.noPortfolios}</span>
            )}
          </dd>
        </div>
        <div className="journal-details-row">
          <dt>{ru.adminPanel.ip}</dt>
          <dd className="journal-details-inline journal-details-inline-wrap">
            {event.ip ? (
              <>
                <code className="journal-details-code">{event.ip}</code>
                <CopyButton value={event.ip} label={ru.journalUi.copyIp} testId="journal-copy-ip" />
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
                  label={ru.journalUi.copyUserAgent}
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
        <h3>{ru.journalUi.metadata}</h3>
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
          <p className="journal-details-empty">{ru.journalUi.noMetadata}</p>
        )}
      </section>

      <section className="journal-details-section">
        <h3>{ru.journalUi.technical}</h3>
        <button
          type="button"
          className="journal-details-raw-toggle"
          data-testid="journal-raw-toggle"
          aria-expanded={showRaw}
          aria-controls={rawId}
          onClick={() => setShowRaw((current) => !current)}
        >
          {showRaw ? ru.journalUi.hideTechnical : ru.journalUi.showTechnical}
        </button>
        {showRaw && (
          <div id={rawId} className="journal-details-raw-wrap">
            <p className="journal-details-muted">{ru.journalUi.rawPayload}</p>
            <pre className="journal-details-raw">{rawPayload}</pre>
          </div>
        )}
      </section>
    </aside>
  );
}
