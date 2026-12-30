import { creditAlertValues, financialCategories, type NotificationType, type Portfolio } from './contracts';
import { settingsRu } from './settings-ru';
import type { Values, Scope } from './notification-preferences';
import type { Editor } from './notification-matrix';

const t = settingsRu.notifications;
const f = t.financial;
export function FinancialOptions({
  type,
  scope,
  editor,
  portfolio,
}: {
  type: NotificationType;
  scope: Scope;
  editor: Editor;
  portfolio: Portfolio | undefined;
}) {
  const v = editor.get(scope);
  const change = (values: Values) => editor.change(scope, values);
  if (type === 'credit')
    return (
      <details>
        <summary>{f.creditReasons}</summary>
        {creditAlertValues.map((reason) => (
          <label key={reason}>
            <input
              type="checkbox"
              checked={v.creditReasons?.[reason] ?? true}
              onChange={(e) => change({ creditReasons: { ...v.creditReasons, [reason]: e.target.checked } })}
            />
            {f.reasons[reason]}
          </label>
        ))}
      </details>
    );
  if (!(type in financialCategories)) return null;
  function number(
    field: 'daysBefore' | 'daysAhead' | 'delayDays' | 'usagePercent' | 'repeatDays',
    fallback: number,
  ) {
    return (
      <label>
        {field === 'daysBefore' || field === 'daysAhead' ? t[field] : f[field]}
        <input
          type="number"
          min={field === 'daysAhead' || field === 'usagePercent' ? 1 : 0}
          max={field === 'daysBefore' ? 14 : field === 'usagePercent' ? 100 : 30}
          placeholder={String(fallback)}
          value={v[field] ?? ''}
          onChange={(e) => change({ [field]: e.target.value === '' ? null : e.target.valueAsNumber })}
        />
      </label>
    );
  }
  function amount(field: 'threshold' | 'minAmount' | 'maxAmount' | 'minDifference') {
    return (
      <label>
        {f[field]}
        <input
          inputMode="numeric"
          pattern="[0-9]+"
          value={v[field] ?? ''}
          onChange={(e) => change({ [field]: e.target.value || null })}
        />
      </label>
    );
  }
  function choices(field: 'excludedAccountIds' | 'categoryIds') {
    const options = field === 'categoryIds' ? portfolio?.categories : portfolio?.accounts;
    return options?.length ? (
      <details>
        <summary>{f[field]}</summary>
        {options.map(({ id, name }) => {
          const selected = v[field] ?? [];
          return (
            <label key={id}>
              <input
                type="checkbox"
                checked={selected.includes(id)}
                onChange={(e) => {
                  const ids = e.target.checked ? [...selected, id] : selected.filter((x) => x !== id);
                  change({ [field]: ids.length ? ids : null });
                }}
              />
              {name}
            </label>
          );
        })}
      </details>
    ) : null;
  }
  const schedule = ['incomeExpected', 'weekendShift', 'seriesEnding', 'creditPayoffSoon'].includes(type);
  const thresholds =
    type === 'budgetThreshold' ? 'budgetThresholds' : type === 'goalMilestone' ? 'goalMilestones' : null;
  const levels = thresholds ? (v[thresholds] ?? (type === 'budgetThreshold' ? [80, 100] : [25, 50, 75])) : [];
  const reminders = v.reminders ?? [];
  const operation = [
    'incomeExpected',
    'incomeLate',
    'amountChanged',
    'dueChanged',
    'planCancelled',
    'seriesEnding',
    'weekendShift',
    'paymentShortfall',
  ].includes(type);
  return (
    <>
      {thresholds && (
        <details>
          <summary>
            {f[thresholds]} · {levels.join(', ')}
          </summary>
          {levels.map((value, i) => (
            <div key={i}>
              <input
                aria-label={f[thresholds]}
                type="number"
                min="1"
                max="100"
                value={value}
                onChange={(e) =>
                  change({ [thresholds]: levels.map((x, j) => (j === i ? e.target.valueAsNumber : x)) })
                }
              />
              <button
                type="button"
                onClick={() =>
                  change({ [thresholds]: levels.length === 1 ? null : levels.filter((_, j) => i !== j) })
                }
              >
                {f.remove}
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={levels.length >= 20}
            onClick={() => change({ [thresholds]: [...levels, 90] })}
          >
            {f.add}
          </button>
        </details>
      )}
      {['budgetEnd', 'goalDue', 'goalContribution'].includes(type) &&
        number('daysBefore', type === 'goalDue' ? 7 : 0)}
      {['lowBalance', 'negativeBalance', 'lowFree', 'cashGapRecovered', 'paymentShortfall'].includes(type) &&
        number('daysAhead', 7)}
      {['lowBalance', 'lowFree', 'envelopeLow'].includes(type) && amount('threshold')}
      {type === 'creditUsage' && number('usagePercent', 80)}
      {type === 'incomeLate' && number('delayDays', 0)}
      {type === 'amountChanged' && amount('minDifference')}
      {['amountChanged', 'dueChanged', 'planCancelled'].includes(type) && (
        <label>
          <input
            type="checkbox"
            checked={v.excludeOwn ?? true}
            onChange={(e) => change({ excludeOwn: e.target.checked })}
          />
          {f.excludeOwn}
        </label>
      )}
      {schedule && (
        <>
          {number('daysBefore', 2)}
          {number('repeatDays', reminders.length ? 1 : 0)}
          {reminders.map((row, i) => {
            const patch = (value: Partial<typeof row>) =>
              change({ reminders: reminders.map((x, j) => (i === j ? { ...x, ...value } : x)) });
            return (
              <div key={i}>
                <label>
                  {t.daysBefore}
                  <input
                    type="number"
                    min="0"
                    max={v.daysBefore ?? 2}
                    value={row.daysBefore}
                    onChange={(e) => patch({ daysBefore: e.target.valueAsNumber })}
                  />
                </label>
                <label>
                  {f.time}
                  <input type="time" value={row.time} onChange={(e) => patch({ time: e.target.value })} />
                </label>
                <button type="button" onClick={() => change({ reminders: reminders.filter((_, j) => i !== j) })}>
                  {f.remove}
                </button>
              </div>
            );
          })}
          <button
            type="button"
            disabled={reminders.length >= 20}
            onClick={() => change({ reminders: [...reminders, { daysBefore: 0, time: '09:00' }] })}
          >
            {f.add} · {f.time}
          </button>
        </>
      )}
      {(operation || ['lowBalance', 'negativeBalance'].includes(type)) && (
        <label>
          {f.currency}
          <input
            maxLength={3}
            value={v.currency ?? ''}
            onChange={(e) => change({ currency: e.target.value.toUpperCase() || null })}
          />
        </label>
      )}
      {(operation || type.startsWith('credit') || ['lowBalance', 'negativeBalance'].includes(type)) &&
        choices('excludedAccountIds')}
      {operation && (
        <>
          {choices('categoryIds')}
          {amount('minAmount')}
          {amount('maxAmount')}
        </>
      )}
    </>
  );
}
