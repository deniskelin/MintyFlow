import { useState } from 'react';
import {
  mandatorySecurityTypes,
  notificationCategories,
  type NotificationSchedule,
  type NotificationDigest,
  type NotificationStage,
  type NotificationSettings,
  type Portfolio,
  type NotificationProfile,
} from './contracts';
import {
  localMinute,
  morning,
  pauseInstant,
  type Preference,
  type Scope,
  type Values,
} from './notification-preferences';
import { settingsRu } from './settings-ru';

const t = settingsRu.notifications;
const p = t.plan;
const channels = ['center', 'push', 'email'] as const;
const frequencies = ['daily', 'weekly', 'monthly'] as const;
function keys<T extends object>(record: T) {
  return Object.keys(record) as (keyof T)[];
}
function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
}
function initial(frequency: NotificationDigest['frequency']): NotificationDigest {
  return {
    time: '09:00',
    channels: ['center'],
    portfolioIds: [],
    sections: ['today', 'risks'],
    splitByPortfolio: false,
    skipEmpty: true,
    ...(frequency === 'daily' ? { frequency } : { frequency, day: 1 }),
  };
}
type Props = {
  data: NotificationSettings;
  portfolios: Portfolio[];
  schedule: NotificationSchedule;
  get: (scope: Scope) => Values;
  apply: (rows: Preference[], edits: NotificationSchedule) => void;
};
function Check({ label, on, change }: { label: string; on: boolean; change: () => void }) {
  return (
    <label>
      <input type="checkbox" checked={on} onChange={change} />
      {label}
    </label>
  );
}
function Profiles({ data, schedule, get, apply }: Props) {
  const [selected, setSelected] = useState<NotificationProfile>();
  const current = schedule.profile ?? 'recommended';
  const rows: Preference[] = [];
  const daily = selected === 'dailyDigest' && !schedule.digests?.some((d) => d.frequency === 'daily');
  if (selected) {
    const counter = selected === 'minimal' || selected === 'dailyDigest' ? 'important' : 'all';
    if (get({}).counter !== counter) rows.push({ scope: {}, values: { counter } });
    for (const type of data.catalog) {
      if (mandatorySecurityTypes.has(type)) continue;
      const category = notificationCategories[type];
      const important = ['overdue', 'cashGap', 'credit', 'assigned'].includes(type) || category === 'security';
      const enabled =
        important ||
        selected === 'maximum' ||
        (selected === 'family' && ['activity', 'membership', 'payments'].includes(category)) ||
        (selected === 'financialControl' && !['activity', 'membership', 'system'].includes(category));
      const mode = selected === 'recommended' ? null : enabled ? 'immediate' : 'off';
      const scope = { type, channel: 'center' } as const;
      if ((get(scope).mode ?? null) !== mode) rows.push({ scope, values: { mode } });
    }
  }
  return (
    <details>
      <summary>
        {p.profiles} · {p.names[current]}
      </summary>
      <p>{p.profileHint}</p>
      <label>
        {p.profile}
        <select
          value={selected ?? ''}
          onChange={(e) => setSelected(keys(p.names).find((id) => id === e.target.value))}
        >
          <option value="">{t.preview}</option>
          {keys(p.names)
            .filter((id) => id !== 'custom')
            .map((id) => (
              <option key={id} value={id}>
                {p.names[id]}
              </option>
            ))}
        </select>
      </label>
      {selected && (
        <fieldset>
          <legend>
            {t.preview} · {p.names[selected]}
          </legend>
          {daily && <p>{p.addDaily}</p>}
          {!daily && !rows.length && <p>{p.unchanged}</p>}
          {!!rows.length && (
            <ul>
              {rows.map(({ scope, values }) => (
                <li key={scope.type ?? 'counter'}>
                  {scope.type ? t.types[scope.type] + ' · ' + t.channels.center : t.counter} →{' '}
                  {values.counter ? t.counters[values.counter] : values.mode ? t[values.mode] : t.inherit}
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              apply(rows, {
                profile: selected,
                ...(daily && { digests: [...(schedule.digests ?? []), initial('daily')] }),
              });
              setSelected(undefined);
            }}
          >
            {p.apply}
          </button>
        </fieldset>
      )}
    </details>
  );
}
function Digest({
  item,
  portfolios,
  change,
}: {
  item: NotificationDigest;
  portfolios: Portfolio[];
  change: (item: NotificationDigest) => void;
}) {
  return (
    <fieldset>
      <legend>{p.frequencies[item.frequency]}</legend>
      <div className="notify-row">
        <label>
          {p.time}
          <input
            type="time"
            required
            value={item.time}
            onChange={(e) => change({ ...item, time: e.target.value })}
          />
        </label>
        {item.frequency === 'weekly' && (
          <label>
            {p.weekday}
            <select value={item.day} onChange={(e) => change({ ...item, day: Number(e.target.value) })}>
              {t.weekdays.map((day, i) => (
                <option key={day} value={i + 1}>
                  {day}
                </option>
              ))}
            </select>
          </label>
        )}
        {item.frequency === 'monthly' && (
          <label>
            {p.date}
            <select value={item.day} onChange={(e) => change({ ...item, day: Number(e.target.value) })}>
              {Array.from({ length: 31 }, (_, i) => (
                <option key={i}>{i + 1}</option>
              ))}
            </select>
            <small>{p.last}</small>
          </label>
        )}
      </div>
      <fieldset>
        <legend>{p.content}</legend>
        <div className="notify-row">
          {keys(p.sections).map((id) => (
            <Check
              key={id}
              label={p.sections[id]}
              on={item.sections.includes(id)}
              change={() => change({ ...item, sections: toggle(item.sections, id) })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{p.channels}</legend>
        <div className="notify-row">
          {channels.map((id) => (
            <Check
              key={id}
              label={t.channels[id]}
              on={item.channels.includes(id)}
              change={() => change({ ...item, channels: toggle(item.channels, id) })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{p.portfolios}</legend>
        <small>{p.all}</small>
        <div className="notify-row">
          {portfolios.map(({ id, name }) => (
            <Check
              key={id}
              label={name}
              on={item.portfolioIds.includes(id)}
              change={() => change({ ...item, portfolioIds: toggle(item.portfolioIds, id) })}
            />
          ))}
        </div>
      </fieldset>
      <Check
        label={p.split}
        on={item.splitByPortfolio}
        change={() => change({ ...item, splitByPortfolio: !item.splitByPortfolio })}
      />
      <Check label={p.empty} on={item.skipEmpty} change={() => change({ ...item, skipEmpty: !item.skipEmpty })} />
    </fieldset>
  );
}
const defaults: NotificationStage[] = channels.map((channel, index) => ({
  channel,
  delayMinutes: index === 0 ? 0 : index === 1 ? 10 : 30,
  condition: 'unread',
}));
function Stages({ items, change }: { items: NotificationStage[]; change: (items: NotificationStage[]) => void }) {
  const unused = channels.find((channel) => !items.some((stage) => stage.channel === channel));
  return (
    <>
      {items.map((item, index) => {
        function edit(fields: Partial<NotificationStage>) {
          change(
            items.map((stage, i) =>
              i === index
                ? { ...stage, ...fields }
                : stage.channel === fields.channel
                  ? { ...stage, channel: item.channel }
                  : stage,
            ),
          );
        }
        return (
          <fieldset key={index}>
            <legend>
              {p.stage} {index + 1}
            </legend>
            <div className="notify-row">
              <label>
                {t.channel}
                <select
                  value={item.channel}
                  onChange={(e) => {
                    const channel = channels.find((c) => c === e.target.value);
                    if (channel) edit({ channel });
                  }}
                >
                  {channels.map((c) => (
                    <option key={c} value={c}>
                      {t.channels[c]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {p.delay}
                <input
                  type="number"
                  min={0}
                  max={1440}
                  required
                  value={Number.isNaN(item.delayMinutes) ? '' : item.delayMinutes}
                  onChange={(e) => edit({ delayMinutes: e.target.valueAsNumber })}
                />
              </label>
              <label>
                {p.condition}
                <select
                  value={item.condition}
                  onChange={(e) =>
                    edit({ condition: e.target.value === 'unread' ? 'unread' : 'importanceIncreased' })
                  }
                >
                  <option value="unread">{p.unread}</option>
                  <option value="importanceIncreased">{p.importanceIncreased}</option>
                </select>
              </label>
              {items.length > 1 && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => change(items.filter((_, i) => i !== index))}
                >
                  {p.remove}
                </button>
              )}
            </div>
          </fieldset>
        );
      })}
      {unused && (
        <button
          type="button"
          className="secondary"
          onClick={() =>
            change([
              ...items,
              {
                channel: unused,
                delayMinutes: Math.min(1440, (items.at(-1)?.delayMinutes ?? 0) + 10),
                condition: 'unread',
              },
            ])
          }
        >
          {p.add}
        </button>
      )}
    </>
  );
}
export default function Plan(props: Props) {
  const {
    schedule,
    data: { timezone, catalog },
    portfolios,
    apply,
  } = props;
  const { digests = [], grouping, delivery, vacation, quietExit, allowCriticalDuringQuiet } = schedule;
  const subscriptions = schedule.subscriptions ?? {
    features: false,
    changes: false,
    maintenance: false,
    recommendations: false,
  };
  const edit = (fields: NotificationSchedule) => apply([], fields);
  const sequential = delivery?.mode === 'sequential';
  const active =
    vacation && (vacation !== props.data.schedule?.vacation || Date.parse(vacation.until) > Date.now());
  return (
    <>
      <Profiles {...props} />
      <details>
        <summary>{p.digests}</summary>
        <p>{timezone}</p>
        <Check
          label={p.group}
          on={!!grouping?.enabled}
          change={() => edit({ grouping: grouping?.enabled ? null : { enabled: true, windowMinutes: 15 } })}
        />
        {frequencies.map((frequency) => {
          const list = digests ?? [];
          const item = list.find((d) => d.frequency === frequency);
          const rest = list.filter((d) => d.frequency !== frequency);
          return (
            <div key={frequency}>
              <Check
                label={p.frequencies[frequency]}
                on={!!item}
                change={() => edit({ digests: item ? (rest.length ? rest : null) : [...list, initial(frequency)] })}
              />
              {item && (
                <Digest
                  item={item}
                  portfolios={portfolios}
                  change={(value) => edit({ digests: list.map((d) => (d === item ? value : d)) })}
                />
              )}
            </div>
          );
        })}
      </details>
      <details>
        <summary>{p.delivery}</summary>
        <p>{p.parallel}</p>
        <Check
          label={p.sequential}
          on={sequential}
          change={() => edit({ delivery: sequential ? null : { mode: 'sequential', stages: defaults } })}
        />
        {sequential && (
          <Stages items={delivery.stages} change={(stages) => edit({ delivery: { mode: 'sequential', stages } })} />
        )}
      </details>
      <details>
        <summary>{p.quiet}</summary>
        <label>
          {p.exit}
          <select
            value={quietExit ?? ''}
            onChange={(e) =>
              edit({
                quietExit: (['digest', 'individual', 'skip'] as const).find((id) => id === e.target.value) ?? null,
              })
            }
          >
            <option value="">{t.inherit}</option>
            {(['digest', 'individual', 'skip'] as const).map((id) => (
              <option key={id} value={id}>
                {p[id]}
              </option>
            ))}
          </select>
        </label>
        <Check
          label={p.urgent}
          on={!!allowCriticalDuringQuiet}
          change={() => edit({ allowCriticalDuringQuiet: allowCriticalDuringQuiet ? null : true })}
        />
        <p>{p.priority}</p>
        <Check
          label={p.vacation}
          on={!!active}
          change={() =>
            edit({
              vacation: active
                ? null
                : { until: pauseInstant(morning(new Date(), timezone, false), timezone), allowedTypes: [] },
            })
          }
        />
        {vacation && !active && <small>{p.expired}</small>}
        {vacation && active && (
          <>
            <label>
              {p.until} · {timezone}
              <input
                type="datetime-local"
                required
                min={localMinute(new Date(), timezone)}
                value={vacation.until ? localMinute(new Date(vacation.until), timezone) : ''}
                onChange={(e) => edit({ vacation: { ...vacation, until: pauseInstant(e.target.value, timezone) } })}
              />
            </label>
            <details>
              <summary>
                {p.allowed} · {vacation.allowedTypes.length}
              </summary>
              {catalog.map((type) => (
                <Check
                  key={type}
                  label={t.types[type]}
                  on={vacation.allowedTypes.includes(type)}
                  change={() =>
                    edit({ vacation: { ...vacation, allowedTypes: toggle(vacation.allowedTypes, type) } })
                  }
                />
              ))}
            </details>
          </>
        )}
      </details>
      <details>
        <summary>{p.news}</summary>
        {keys(p.subscriptions).map((key) => (
          <Check
            key={key}
            label={p.subscriptions[key]}
            on={subscriptions[key]}
            change={() => edit({ subscriptions: { ...subscriptions, [key]: !subscriptions[key] } })}
          />
        ))}
      </details>
    </>
  );
}
