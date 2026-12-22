import { useState } from 'react';
import { ru } from '../ru';
import { JournalDetails } from './JournalDetails';
import { JournalFilters } from './JournalFilters';
import { JournalTable } from './JournalTable';
import { JournalToolbar } from './JournalToolbar';
import type { JournalEventView, JournalProps } from './types';
import { useJournal } from './useJournal';

export type { JournalEventView, JournalProps } from './types';

export function Journal(props: JournalProps) {
  const { title, hint } = props;
  const journal = useJournal(props);
  const [selectedEvent, setSelectedEvent] = useState<JournalEventView>();
  const { data, error, busy, filters, views, hasActive, load, resetFilters } = journal;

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
          {!views.length ? (
            <div className="journal-empty">
              <p>{hasActive ? ru.adminPanel.journalEmptyFiltered : ru.adminPanel.journalEmpty}</p>
              {hasActive && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setSelectedEvent(undefined);
                    resetFilters();
                  }}
                >
                  {ru.adminPanel.resetFilters}
                </button>
              )}
            </div>
          ) : (
            <JournalTable events={views} onOpen={setSelectedEvent} />
          )}
          <div className="admin-pager">
            <button
              type="button"
              className="secondary"
              disabled={busy || data.page <= 1}
              onClick={() => void load(data.page - 1, filters)}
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
              onClick={() => void load(data.page + 1, filters)}
            >
              {ru.adminPanel.next}
            </button>
          </div>
          <JournalDetails event={selectedEvent} onClose={() => setSelectedEvent(undefined)} />
        </>
      )}
    </div>
  );
}
