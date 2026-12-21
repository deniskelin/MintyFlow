import { ru } from '../ru';
import type { JournalDetailsProps } from './types';
import './journal-details.css';

export function JournalDetails({ event, onClose }: JournalDetailsProps) {
  if (!event) return null;
  return (
    <aside className="journal-event-details journal-details" data-testid="journal-details">
      <div className="journal-details-head">
        <strong>{event.action.label}</strong>
        <button type="button" className="plain" aria-label={ru.close} onClick={onClose}>
          ×
        </button>
      </div>
      <dl className="admin-dl">
        <div>
          <dt>{ru.adminPanel.actor}</dt>
          <dd>{event.actor.label}</dd>
        </div>
        <div>
          <dt>{ru.adminPanel.category}</dt>
          <dd>{event.category.label}</dd>
        </div>
        <div>
          <dt>{ru.adminPanel.deviceFilter}</dt>
          <dd>{event.device.label}</dd>
        </div>
        {event.target && (
          <div>
            <dt>{ru.adminPanel.entity}</dt>
            <dd>{event.target.id}</dd>
          </div>
        )}
        {event.portfolios.length > 0 && (
          <div>
            <dt>{ru.adminPanel.portfoliosIds}</dt>
            <dd>{event.portfolios.map((portfolio) => portfolio.name).join(', ')}</dd>
          </div>
        )}
        {event.ip && (
          <div>
            <dt>{ru.adminPanel.ip}</dt>
            <dd>{event.ip}</dd>
          </div>
        )}
        {event.userAgent && (
          <div>
            <dt>User-Agent</dt>
            <dd className="admin-agent">{event.userAgent}</dd>
          </div>
        )}
      </dl>
      {event.metadata && Object.keys(event.metadata).length > 0 && (
        <details className="admin-event-details">
          <summary>{ru.adminPanel.details}</summary>
          <dl>
            {Object.entries(event.metadata).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </aside>
  );
}
