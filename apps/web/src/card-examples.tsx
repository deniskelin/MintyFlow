import { obligations, kopeks, ZERO, toDateOnly, withdrawalFee } from '@mintyflow/core';
import type { CreditPreview } from '@mintyflow/contracts';
import { rubles } from './finance';
import { accountsRu } from './accounts-ru';
import type { CreditPolicyDraft } from './credit-policy-draft';

export const descriptions = {
  MANUAL: 'Укажите суммы и крайние сроки из выписки банка.',
  CYCLE: 'К концу каждого расчётного периода прибавляются дни льготы.',
  CALENDAR: 'Банк закрывает выписку и назначает платёж в определённые числа месяца.',
  FIRST: 'Первая трата запускает общий срок. Следующий начнётся после полного погашения.',
  EACH: 'У каждой операции свой срок погашения.',
};
const date = (v: string) => v.split('-').reverse().join('.');
export function examples({ policy: t, sourceName: source }: CreditPolicyDraft) {
  const mode = t.mode ?? 'MANUAL';
  const start = toDateOnly(t.start ?? '');
  const terms = {
    start,
    mode,
    manual: [],
    eligible: ['PURCHASE'],
    cycle: t.cycle ?? 30,
    grace: t.grace ?? 50,
    closingDay: t.closingDay ?? 1,
    paymentDay: t.paymentDay ?? 11,
    strategy: 'MIN' as const,
    minimum: t.minimum ?? '0',
    rate: t.rate ?? 0,
    minimumCap: t.minimumCap ?? 0,
    minimumStep: t.minimumStep ?? '0',
    percent: 0,
    fixed: '0',
    leadDays: 0,
  };
  const bill = (debt: bigint) =>
    obligations(terms, ZERO, [{ kind: 'PURCHASE', date: start, amount: kopeks(debt), planned: false }])[0];
  const rates: { basis: 'ALL' | 'EXCESS'; low: string; high: string; feeRate: number } = {
    basis: t.basis === 'ALL' ? 'ALL' : 'EXCESS',
    low: t.low ?? '0',
    high: t.high ?? '0',
    feeRate: t.feeRate ?? 0,
  };
  const cap = kopeks(BigInt(t.cap ?? '0'));
  const strategy = t.strategy ?? 'GRACE';
  const limit =
    t.interestLimit === 'LINKED'
      ? cap
      : t.interestLimit && typeof t.interestLimit === 'object' && t.interestLimit.applies.includes('WITHDRAW')
        ? BigInt(t.interestLimit.cap)
        : undefined;
  return {
    grace:
      mode === 'MANUAL'
        ? 'Суммы и даты берём из выписки.'
        : t.eligible?.includes('PURCHASE')
          ? 'Покупка ' + date(start) + ' → погасить до ' + date(bill(3000000n)!.due) + ' включительно.'
          : 'Покупки не входят в льготный период.',
    minimum: [3000000n, 400000n]
      .map(
        (n) =>
          'Долг ' +
          rubles(String(n)) +
          ' → ' +
          rubles(String(obligations({ ...terms, mode: 'EACH' }, kopeks(n), [])[0]!.minimum)),
      )
      .join(' · '),
    fees: t.applies?.includes('WITHDRAW')
      ? [cap > 0n ? cap : 100000n, cap + 1000000n].map((n) => (
          <div key={String(n)}>
            Снятие {rubles(String(n))} · комиссия {rubles(String(withdrawalFee(kopeks(n), cap, rates)))}
            {mode !== 'MANUAL' &&
              t.eligible?.includes('WITHDRAW') &&
              limit !== undefined &&
              ' · в пределах льготы ' + rubles(String(n < limit ? n : limit))}
          </div>
        ))
      : 'Лимит не применяется к снятию наличных.',
    planning:
      t.planning === 'ONLY'
        ? 'Покажем сроки без создания переводов.'
        : (t.planning === 'AUTO' ? 'Запланируем перевод' : 'Предложим создать перевод') +
          (t.source ? ' со счёта «' + source + '»' : ' после выбора счёта') +
          (t.planning === 'AUTO' ? ' за ' + (t.leadDays ?? 0) + ' дн. до срока' : ' в срок платежа') +
          '. Цель — ' +
          accountsRu.creditStrategies[strategy].toLowerCase() +
          '.',
  };
}
export function Impact({
  preview,
  previous,
}: {
  preview: CreditPreview;
  previous: CreditPreview['report'] | undefined;
}) {
  function next(report?: CreditPreview['report']) {
    const bill = report?.bills.find((b) => BigInt(b.amount) > BigInt(b.paid));
    return bill ? date(bill.due) + ' · ' + rubles(bill.target) : 'Нет открытых платежей';
  }
  const transfer = (row: CreditPreview['changes'][number]['before']) =>
    row ? date(row.due) + ' · ' + rubles(row.amount) + ' · ' + row.account : '—';
  return (
    <div className="card-impact">
      <h2 tabIndex={-1}>Изменения в планировании</h2>
      <h3>Ближайший срок и целевая сумма</h3>
      <p>Сейчас · {next(previous)}</p>
      <p>После сохранения · {next(preview.report)}</p>
      <h3>Изменения плановых переводов · {preview.changes.length}</h3>
      {preview.changes.map((change, i) => (
        <p key={i}>
          {change.draw ? 'Снятие' : 'Погашение'} · {transfer(change.before)} → {transfer(change.after)}
        </p>
      ))}
      <small>Пока ничего не сохранено. Проверьте даты и суммы.</small>
    </div>
  );
}
