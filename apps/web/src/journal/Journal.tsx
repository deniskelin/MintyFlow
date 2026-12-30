import { useEffect, useRef } from 'react';
import { formatPeriod } from '../period';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { formatDateTime, userTimezone } from '../timezone';
import { journalRu } from './journal-ru';
import { JournalDetails } from './JournalDetails';
import { JournalFilters } from './JournalFilters';
import { JournalTable } from './JournalTable';
import { JournalToolbar } from './JournalToolbar';
import type { JournalProps } from './types';
import { useJournal } from './useJournal';

export type { JournalEventView, JournalProps } from './types';

export function Journal(props: JournalProps) {
  const { title, hint } = props;
  const journal = useJournal(props);
  const {
    data,
    error,
    busy,
    filters,
    views,
    hasActive,
    page,
    selectedEvent,
    eventId,
    eventUnavailable,
    hasNewEvents,
    lastUpdated,
    retentionDays,
    resultsFocusToken,
    resetFilters,
    refresh,
  } = journal;
  const resultsRef = useRef<HTMLDivElement>(null);
  const previousPage = useRef(page);
  const previousFocusToken = useRef(resultsFocusToken);
  const pendingFocus = useRef(false);

  useEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    resultsRef.current?.scrollIntoView({ block: 'start' });
  }, [page]);

  useEffect(() => {
    if (previousFocusToken.current === resultsFocusToken) return;
    previousFocusToken.current = resultsFocusToken;
    pendingFocus.current = true;
  }, [resultsFocusToken]);

  useEffect(() => {
    if (busy || !pendingFocus.current) return;
    const frame = requestAnimationFrame(() => {
      pendingFocus.current = false;
      resultsRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [busy, resultsFocusToken]);

  const retentionLabel =
    retentionDays && retentionDays > 0
      ? journalRu.retentionDays.replace('{days}', String(retentionDays))
      : journalRu.retentionForever;
  const periodLabel = filters.period ? formatPeriod(filters.period) : ru.presetAllTime;
  const updatedLabel = lastUpdated
    ? journalRu.updatedAt.replace('{time}', formatDateTime(lastUpdated, { hour: '2-digit', minute: '2-digit' }))
    : '';

  return (
    <div className="admin-journal" aria-busy={busy}>
      {title && (
        <h3 className="journal-title" tabIndex={-1}>
          {title}
        </h3>
      )}
      {hint && <p className="tg-hint">{hint}</p>}
      <JournalToolbar journal={journal} />
      <JournalFilters journal={journal} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {busy && !data && <p role="status">{ru.adminPanel.journalLoading}</p>}
      {busy && data && (
        <p className="visually-hidden" role="status">
          {ru.adminPanel.refreshing}
        </p>
      )}
      {data && (
        <>
          <div className="journal-results-ref" ref={resultsRef} tabIndex={-1}>
            <div className="journal-results-context">
              <span>
                {journalRu.resultsCount}: {data.total}
              </span>
              <span>
                {journalRu.period}: {periodLabel}
              </span>
              <span>
                {settingsRu.journalUi.timezone}: {userTimezone()}
              </span>
              <span>{retentionLabel}</span>
              {updatedLabel && <span>{updatedLabel}</span>}
              {hasNewEvents && (
                <button
                  type="button"
                  className="journal-button journal-button-secondary journal-new-events"
                  onClick={() => void refresh()}
                >
                  {journalRu.newEvents} · {journalRu.newEventsRefresh}
                </button>
              )}
            </div>
          </div>
          {eventUnavailable && (
            <div className="journal-event-unavailable" role="status">
              <p>{journalRu.eventUnavailable}</p>
              <button type="button" className="plain" onClick={() => journal.closeDetails()}>
                {journalRu.closeDetails}
              </button>
            </div>
          )}
          {!views.length ? (
            <div className="journal-empty">
              <p>{hasActive ? ru.adminPanel.journalEmptyFiltered : ru.adminPanel.journalEmpty}</p>
              {hasActive && (
                <button type="button" className="secondary" onClick={resetFilters}>
                  {ru.adminPanel.resetFilters}
                </button>
              )}
            </div>
          ) : (
            <JournalTable events={views} selectedId={eventId} onOpen={(event) => journal.openDetails(event.id)} />
          )}
          <div className="admin-pager">
            <button
              type="button"
              className="secondary"
              disabled={busy || data.page <= 1}
              onClick={() => journal.goToPage(data.page - 1)}
            >
              {ru.adminPanel.prev}
            </button>
            <span>
              {ru.adminPanel.page} {data.page} {ru.adminPanel.of} {data.totalPages}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={busy || data.page >= data.totalPages}
              onClick={() => journal.goToPage(data.page + 1)}
            >
              {ru.adminPanel.next}
            </button>
          </div>
          <JournalDetails event={selectedEvent} onClose={() => journal.closeDetails()} />
        </>
      )}
    </div>
  );
}
