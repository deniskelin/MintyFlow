import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { journalDateTime, withoutFullIds } from './labels';
import type { JournalEventView, JournalTableProps } from './types';
import './journal-table.css';

function metaSummary(event: JournalEventView) {
  const parts: string[] = [];
  if (event.target) parts.push(event.target.label);
  const targetIsPortfolio =
    event.target?.type === settingsRu.journalUi.targetTypes.portfolio &&
    event.portfolios.some((portfolio) => portfolio.id === event.target?.id);
  const portfolioNames = event.portfolios
    .filter((portfolio) => !(targetIsPortfolio && portfolio.id === event.target?.id))
    .map((portfolio) => portfolio.name);
  if (portfolioNames.length > 0) {
    const label = portfolioNames.length === 1 ? ru.adminPanel.portfolioFilter : ru.adminPanel.portfoliosIds;
    parts.push(label + ': ' + portfolioNames.join(', '));
  }
  return withoutFullIds(parts.join(' · '));
}

export function JournalTable({ events, onOpen }: JournalTableProps) {
  return (
    <div className="journal-table">
      <table className="journal-grid" data-testid="journal-table" aria-label={ru.adminPanel.journalTitle}>
        <colgroup>
          <col className="journal-col-date" />
          <col className="journal-col-action" />
          <col className="journal-col-category" />
          <col className="journal-col-device" />
          <col className="journal-col-actor" />
          <col className="journal-col-result" />
          <col className="journal-col-details" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{ru.adminPanel.dateHeading}</th>
            <th scope="col">{ru.adminPanel.actionHeading}</th>
            <th scope="col">{ru.adminPanel.category}</th>
            <th scope="col">{ru.adminPanel.deviceFilter}</th>
            <th scope="col">{ru.adminPanel.actor}</th>
            <th scope="col">{ru.adminPanel.resultHeading}</th>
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
                <td className="journal-cell journal-cell-date" data-label={ru.adminPanel.dateHeading}>
                  <time dateTime={event.occurredAt}>{journalDateTime(event.occurredAt)}</time>
                </td>
                <td className="journal-cell journal-cell-action" data-label={ru.adminPanel.actionHeading}>
                  <strong>{event.action.label}</strong>
                  {summary && <small>{summary}</small>}
                </td>
                <td className="journal-cell journal-cell-category" data-label={ru.adminPanel.category}>
                  {event.category.label}
                </td>
                <td className="journal-cell journal-cell-device" data-label={ru.adminPanel.deviceFilter}>
                  {withoutFullIds(event.device.label)}
                </td>
                <td className="journal-cell journal-cell-actor" data-label={ru.adminPanel.actor}>
                  {event.actor.label}
                </td>
                <td className="journal-cell journal-cell-result" data-label={ru.adminPanel.resultHeading}>
                  <span className={'admin-badge admin-result-' + event.result.code.toLowerCase()}>
                    {event.result.label}
                  </span>
                </td>
                <td className="journal-cell journal-cell-details">
                  <button
                    type="button"
                    className="journal-details-button"
                    data-testid="journal-details-button"
                    aria-label={settingsRu.journalUi.openDetails + ': ' + event.action.label}
                    aria-haspopup="dialog"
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
