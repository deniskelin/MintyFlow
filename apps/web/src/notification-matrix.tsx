import { FinancialOptions } from './financial-options';
import { useState } from 'react';
import {
  mandatorySecurityTypes,
  personalActivityTypes,
  type Portfolio,
  notificationCategories,
  type NotificationSettings,
  type NotificationType,
} from './contracts';
import { settingsRu } from './settings-ru';
import type { Channel, Preference, Scope, Values } from './notification-preferences';

const t = settingsRu.notifications;
export type Editor = {
  get: (scope: Scope) => Values;
  change: (scope: Scope, values: Values) => void;
};
type Mode = NonNullable<Values['mode']>;
const personal = new Set<NotificationType>([
  ...personalActivityTypes,
  'invitation',
  'accessRevoked',
  'portfolioDeleted',
]);
function ModeSelect({
  disabled,
  label,
  description,
  mode,
  onChange,
}: {
  disabled?: boolean;
  label: string;
  description?: string | undefined;
  mode: Mode | 'mixed' | null | undefined;
  onChange: (mode: Mode | null) => void;
}) {
  return (
    <select
      disabled={disabled}
      aria-label={label}
      aria-describedby={description}
      value={mode ?? ''}
      onChange={(e) =>
        onChange(e.target.value === 'off' ? 'off' : e.target.value === 'immediate' ? 'immediate' : null)
      }
    >
      {mode === 'mixed' && (
        <option value="mixed" disabled>
          {t.mixed}
        </option>
      )}
      <option value="">{t.inherit}</option>
      <option value="immediate">{t.immediate}</option>
      <option value="off">{t.off}</option>
    </select>
  );
}
function Threshold({
  type,
  scope,
  editor,
  defaults,
}: {
  type: NotificationType;
  scope: Scope;
  editor: Editor;
  defaults: Values;
}) {
  const values = editor.get(scope);
  if (type === 'dueToday')
    return (
      <label>
        {t.dueTime}
        <input
          type="time"
          value={values.dueTime ?? ''}
          onChange={(e) => editor.change(scope, { dueTime: e.target.value || null })}
        />
        <small>
          {t.savedRule} · {defaults.dueTime}
        </small>
      </label>
    );
  if (type !== 'upcoming' && type !== 'cashGap') return null;
  const field = type === 'upcoming' ? 'daysBefore' : 'daysAhead';
  return (
    <label>
      {t[field]}
      <input
        type="number"
        min={type === 'upcoming' ? 0 : 1}
        max={type === 'upcoming' ? 14 : 30}
        placeholder={t.inherit}
        value={values[field] ?? ''}
        onChange={(e) => editor.change(scope, { [field]: e.target.value === '' ? null : e.target.valueAsNumber })}
      />
      <small>
        {t.savedRule} · {defaults[field]}
      </small>
    </label>
  );
}
export function NotificationMatrix({
  portfolio,
  data,
  portfolioId,
  editor,
  preview,
}: {
  portfolio: Portfolio | undefined;
  data: NotificationSettings;
  portfolioId: string;
  editor: Editor;
  preview: (rows: Preference[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(false);
  const base = portfolioId ? { portfolioId } : {};
  const visible = data.catalog.filter(
    (type) =>
      (!portfolioId || !personal.has(type)) &&
      t.types[type].toLowerCase().includes(search.trim().toLowerCase()) &&
      (!active || data.effective.some((r) => r.type === type && r.mode === 'immediate')),
  );
  function bulk(types: NotificationType[], label: string) {
    return (
      <div className="notify-grid notify-bulk">
        <strong>{label}</strong>
        {data.channels.map(({ channel }) => {
          const editable = channel === 'center' ? types.filter((type) => !mandatorySecurityTypes.has(type)) : types;
          const modes = new Set(editable.map((type) => editor.get({ ...base, type, channel }).mode ?? null));
          return (
            <div key={channel}>
              <span>{t.channels[channel]}</span>
              <ModeSelect
                disabled={!editable.length}
                label={label + ' · ' + t.channels[channel]}
                mode={modes.size > 1 ? 'mixed' : [...modes][0]}
                onChange={(mode) => {
                  const edits = editable
                    .filter((type) => (editor.get({ ...base, type, channel }).mode ?? null) !== mode)
                    .map((type) => ({ scope: { ...base, type, channel }, values: { mode } }));
                  if (edits.length) preview(edits);
                }}
              />
            </div>
          );
        })}
      </div>
    );
  }
  function cell(type: NotificationType, channel: Channel) {
    const required = channel === 'center' && mandatorySecurityTypes.has(type);
    const rule = data.effective.find((r) => r.type === type && r.channel === channel);
    const scope = { ...base, type, channel };
    return (
      <div key={channel} className="notify-cell">
        <span>{t.channels[channel]}</span>
        <ModeSelect
          description={rule ? type + '-' + channel : undefined}
          label={t.types[type] + ' · ' + t.channels[channel]}
          disabled={required}
          mode={required ? 'immediate' : editor.get(scope).mode}
          onChange={(mode) => editor.change(scope, { mode })}
        />
        {rule && (
          <small id={type + '-' + channel}>
            <span className="notify-sr">{t.savedRule} </span>
            {required ? t.required : t[rule.mode]}
            {rule.reasons.map((reason) => ' · ' + t.reasons[reason])}
          </small>
        )}
      </div>
    );
  }
  return (
    <section>
      <h3>{t.events}</h3>
      <p>{t.explanation}</p>
      {portfolioId && <p>{t.accountOnly}</p>}
      <div className="notify-row">
        <label>
          {t.filter}
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t.active}
        </label>
      </div>
      {!visible.length ? (
        <p role="status">
          {t.empty}{' '}
          <button
            className="secondary"
            type="button"
            onClick={() => {
              setActive(false);
              setSearch('');
            }}
          >
            {t.clear}
          </button>
        </p>
      ) : (
        bulk(visible, t.batch)
      )}
      {[...new Set(visible.map((type) => notificationCategories[type]))].map((category) => {
        const types = visible.filter((type) => notificationCategories[type] === category);
        return (
          <details key={category} open>
            <summary>{t.categories[category]}</summary>
            {types.length > 1 && bulk(types, t.categories[category])}
            {types.map((type) => {
              const rule = data.effective.find((r) => r.type === type && r.channel === 'center');
              return (
                <article key={type} className="notify-grid">
                  <div>
                    <h4>{t.types[type]}</h4>
                    <FinancialOptions type={type} editor={editor} scope={{ ...base, type }} portfolio={portfolio} />
                    <Threshold
                      type={type}
                      scope={{ ...base, type }}
                      editor={editor}
                      defaults={rule?.values ?? {}}
                    />
                    <details>
                      <summary>{t.example}</summary>
                      <p>
                        {t.examples[type]} {t.frequency}
                      </p>
                      {data.effective
                        .filter((r) => r.type === type)
                        .map((r) => (
                          <p key={r.channel}>
                            {t.channels[r.channel]} · {t[r.mode]}{' '}
                            {r.values.daysBefore != null && t.daysBefore + ' ' + r.values.daysBefore}{' '}
                            {r.values.daysAhead != null && t.daysAhead + ' ' + r.values.daysAhead}{' '}
                            {r.values.dueTime} {r.values.onlyAssigned && t.assigned}
                          </p>
                        ))}
                    </details>
                  </div>
                  {data.channels.map(({ channel }) => cell(type, channel))}
                </article>
              );
            })}
          </details>
        );
      })}
    </section>
  );
}
