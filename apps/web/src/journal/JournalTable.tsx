import { ru } from '../ru';
import { journalDateTime } from './labels';
import type { JournalTableProps } from './types';
import './journal-table.css';

export function JournalTable({ events, onOpen }: JournalTableProps) {
  return (
    <div className="journal-table" data-testid="journal-table">
      <div className="journal-row journal-table-head" aria-hidden="true">
        <span />
        <span>{ru.adminPanel.dateHeading}</span>
        <span>{ru.adminPanel.actionHeading}</span>
        <span>{ru.adminPanel.category}</span>
        <span>{ru.adminPanel.deviceFilter}</span>
        <span>{ru.adminPanel.actor}</span>
        <span>{ru.adminPanel.resultHeading}</span>
      </div>
      <ol className="admin-events">
        {events.map((event) => {
          const metaSummary = [
            event.target ? ru.adminPanel.entity + ': ' + event.target.id : '',
            event.portfolios.length > 0
              ? ru.adminPanel.portfoliosIds + ': ' + event.portfolios.map((portfolio) => portfolio.name).join(', ')
              : '',
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <li key={event.id} className="admin-event" data-testid="journal-row">
              <button type="button" className="journal-row journal-event-main" onClick={() => onOpen(event)}>
                <span className="journal-chevron" aria-hidden="true">
                  ›
                </span>
                <time dateTime={event.occurredAt}>{journalDateTime(event.occurredAt)}</time>
                <span className="journal-action-cell">
                  <strong>{event.action.label}</strong>
                  {metaSummary && <small>{metaSummary}</small>}
                </span>
                <span className="journal-category-cell">{event.category.label}</span>
                <span className="journal-device-cell">{event.device.label}</span>
                <span className="journal-actor-cell">{event.actor.label}</span>
                <span className="journal-result-cell">
                  <span className={'admin-badge admin-result-' + event.result.code.toLowerCase()}>
                    {event.result.label}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
