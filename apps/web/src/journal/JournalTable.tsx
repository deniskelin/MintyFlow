import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { journalRu } from './journal-ru';
import { journalDateTime, withoutFullIds } from './labels';
import type { JournalEventView, JournalTableProps } from './types';
import './journal-table.css';

function metaSummary(event: JournalEventView) {
  const targetIsPortfolio =
    event.target?.type === settingsRu.journalUi.targetTypes.portfolio &&
    event.portfolios.some((portfolio) => portfolio.id === event.target?.id);
  const portfolioNames = event.portfolios
    .filter((portfolio) => !(targetIsPortfolio && portfolio.id === event.target?.id))
    .map((portfolio) => portfolio.name);
  if (portfolioNames.length === 0) return '';
  const label = portfolioNames.length === 1 ? ru.adminPanel.portfolioFilter : ru.adminPanel.portfoliosIds;
  return withoutFullIds(label + ': ' + portfolioNames.join(', '));
}

export function JournalTable({ events, onOpen, selectedId }: JournalTableProps) {
  return (
    <div className="journal-table">
      <table className="journal-grid" data-testid="journal-table" aria-label={ru.adminPanel.journalTitle}>
        <colgroup>
          <col className="journal-col-date" />
          <col className="journal-col-actor" />
          <col className="journal-col-action" />
          <col className="journal-col-target" />
          <col className="journal-col-device" />
          <col className="journal-col-result" />
          <col className="journal-col-details" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{journalRu.whenColumn}</th>
            <th scope="col">{journalRu.whoColumn}</th>
            <th scope="col">{journalRu.whatColumn}</th>
            <th scope="col">{journalRu.targetColumn}</th>
            <th scope="col">{journalRu.deviceColumn}</th>
            <th scope="col">{journalRu.resultColumn}</th>
            <th scope="col" className="journal-head-details">
              <span className="visually-hidden">{settingsRu.journalUi.detailsColumn}</span>
            </th>
          </tr>
        </thead>
        <tbody className="admin-events">
          {events.map((event) => {
            const summary = metaSummary(event);
            return (
              <tr key={event.id} className="admin-event" data-testid="journal-row">
                <td className="journal-cell journal-cell-date" data-label={journalRu.whenColumn}>
                  <span className="journal-mobile-label">{journalRu.whenColumn}</span>
                  <span className="journal-cell-value">
                    <time dateTime={event.occurredAt}>{journalDateTime(event.occurredAt)}</time>
                  </span>
                </td>
                <td className="journal-cell journal-cell-actor" data-label={journalRu.whoColumn}>
                  <span className="journal-mobile-label">{journalRu.whoColumn}</span>
                  <span className="journal-cell-value">{event.actor.label}</span>
                </td>
                <td className="journal-cell journal-cell-action" data-label={journalRu.whatColumn}>
                  <span className="journal-mobile-label">{journalRu.whatColumn}</span>
                  <span className="journal-cell-value">
                    <strong>{event.action.label}</strong>
                    <small>{event.category.label + (summary ? ' · ' + summary : '')}</small>
                  </span>
                </td>
                <td className="journal-cell journal-cell-target" data-label={journalRu.targetColumn}>
                  <span className="journal-mobile-label">{journalRu.targetColumn}</span>
                  <span className="journal-cell-value">
                    {event.target ? withoutFullIds(event.target.label) : settingsRu.journalUi.noTarget}
                  </span>
                </td>
                <td className="journal-cell journal-cell-device" data-label={journalRu.deviceColumn}>
                  <span className="journal-mobile-label">{journalRu.deviceColumn}</span>
                  <span className="journal-cell-value">{withoutFullIds(event.device.label)}</span>
                </td>
                <td className="journal-cell journal-cell-result" data-label={journalRu.resultColumn}>
                  <span className="journal-mobile-label">{journalRu.resultColumn}</span>
                  <span className="journal-cell-value">
                    <span className={'admin-badge admin-result-' + event.result.code.toLowerCase()}>
                      {event.result.label}
                    </span>
                  </span>
                </td>
                <td className="journal-cell journal-cell-details">
                  <button
                    type="button"
                    className="journal-details-button"
                    data-testid="journal-details-button"
                    aria-label={settingsRu.journalUi.openDetails + ': ' + event.action.label}
                    aria-haspopup="dialog"
                    aria-expanded={selectedId === event.id}
                    aria-controls="journal-details-panel"
                    onClick={() => onOpen(event)}
                  >
                    {ru.adminPanel.expandEvent}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
