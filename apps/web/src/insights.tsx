import { expenseInsights } from '@mintyflow/core';
import { workspaceScope } from './workspace-scope';
import type { Data } from './workspace';
import type { Jump } from './dashboard';
import { rubles } from './finance';
import { formatDmy as day } from './period';
import { ru } from './ru';
import { insightsRu as t, insightLimits as limits } from './insights-ru';

export type ExpenseFilter = { from: string; to: string; categoryId: string | null; name: string; refunds: boolean };
const money = (n: bigint) => rubles(String(n));
const range = (from: string, to: string) => day(from) + ' – ' + day(to);

export function insights(data: Data, period: { from: string; to: string }, date: string, go: (j: Jump) => void) {
  const scope = workspaceScope(data).selected;
  const categories = new Map(
    scope.flatMap((p) =>
      p.categories.map((c) => [c.id, scope.length > 1 ? p.name + ' · ' + c.name : c.name] as const),
    ),
  );
  const result = expenseInsights(
    data.rows,
    scope.flatMap((p) => p.envelopes),
    period,
    date,
  );
  const { from, to, previousFrom, previousTo, historyFrom, historyTo, start, end } = result;
  const open =
    (categoryId: string | null, name: string, first: string, last: string, refunds = false) =>
    () =>
      go({ date: first, expenses: { from: first, to: last, categoryId, name, refunds } });
  const changes = result.changes.map((c) => {
    const name = categories.get(c.categoryId ?? '') ?? ru.noCategory;
    const delta = c.difference < 0n ? -c.difference : c.difference;
    return {
      ...c,
      name,
      significant: delta >= limits.minimum && c.previous > 0n && delta * 100n >= c.previous * limits.growthPercent,
      text: [
        name,
        range(from, to),
        money(c.current),
        delta ? (c.difference < 0n ? t.less : t.more) + ' ' + money(delta) : t.unchanged,
        t.before + ' ' + range(previousFrom, previousTo),
      ].join(' · '),
      action: open(c.categoryId, name, from, to),
      previousAction: open(c.categoryId, name, previousFrom, previousTo),
      historyAction: open(c.categoryId, name, historyFrom, historyTo),
    };
  });
  const pace = result.pace.map((p) => {
    const name = categories.get(p.categoryId) ?? ru.noCategory;
    return {
      ...p,
      action: open(p.categoryId, name, start, date, true),
      text: [
        name,
        range(start, date),
        t.spent + ' ' + money(p.spent),
        t.budget + ' ' + money(p.budget),
        t.forecast + ' ' + day(end) + ' — ' + money(p.forecast),
        p.exhaustion && (p.exhaustion <= date ? t.exhausted : t.exhaustion) + ' ' + day(p.exhaustion),
      ]
        .filter(Boolean)
        .join(' · '),
    };
  });
  const risk = pace
    .filter(
      (p) =>
        p.exhaustion &&
        p.exhaustion < end &&
        p.forecast * 100n >= p.budget * limits.pacePercent &&
        (Number(date.slice(-2)) >= limits.elapsed || p.spent >= p.budget),
    )
    .sort((a, b) => Number(b.forecast - b.budget - (a.forecast - a.budget)))[0];
  return { changes, pace, risk, history: range(historyFrom, historyTo) };
}

export function InsightDetails({ report }: { report: ReturnType<typeof insights> }) {
  if (!report.changes.length && !report.pace.length) return null;
  return (
    <section className="sheet expense-insights" aria-label={t.title}>
      <h2>{t.title}</h2>
      <p>{t.comparison}</p>
      {report.changes.map((c) => (
        <div key={c.categoryId ?? ''}>
          <button className="plain" onClick={c.action}>
            {c.text}
          </button>
          <button className="plain" onClick={c.previousAction}>
            {t.before} · {money(c.previous)} · {c.name}
          </button>
          <button className="plain" onClick={c.historyAction}>
            {t.average} · {money(c.average)} · {report.history} · {c.name}
          </button>
        </div>
      ))}
      {!!report.pace.length && (
        <>
          <h3>{t.pace}</h3>
          <p>{t.method}</p>
          {report.pace.map((p) => (
            <button key={p.categoryId} className="plain" onClick={p.action}>
              {p.text}
            </button>
          ))}
        </>
      )}
    </section>
  );
}
