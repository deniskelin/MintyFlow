import { obligations, kopeks, ZERO, toDateOnly, withdrawalFee, type PaymentMode } from '@mintyflow/core';
import type { CreditPreview } from '@mintyflow/contracts';
import { kopecks, rubles } from './finance';
import { accountsRu } from './accounts-ru';

export const descriptions = {
  MANUAL: 'Укажите суммы и крайние сроки из выписки банка.',
  CYCLE: 'К концу каждого расчётного периода прибавляются дни льготы.',
  CALENDAR: 'Банк закрывает выписку и назначает платёж в определённые числа месяца.',
  FIRST: 'Первая трата запускает общий срок. Следующий начнётся после полного погашения.',
  EACH: 'У каждой операции свой срок погашения.',
};
const date = (v: string) => v.split('-').reverse().join('.');
export function examples(form: HTMLFormElement, mode: PaymentMode) {
  const f = new FormData(form);
  const value = (k: string) => (f.get(k) as string | null) ?? '';
  const amount = (k: string) => kopecks(value(k) || '0');
  const start = toDateOnly(value('start'));
  const terms = {
    start,
    mode,
    manual: [],
    eligible: ['PURCHASE'],
    cycle: Number(value('cycle')) || 30,
    grace: Number(value('grace')) || 50,
    closingDay: Number(value('closingDay')) || 1,
    paymentDay: Number(value('paymentDay')) || 11,
    strategy: 'MIN' as const,
    minimum: amount('minimum'),
    rate: Number(amount('rate')),
    minimumCap: Number(amount('minimumCap')),
    minimumStep: amount('minimumStep'),
    percent: 0,
    fixed: '0',
    leadDays: 0,
  };
  const bill = (debt: bigint) =>
    obligations(terms, ZERO, [{ kind: 'PURCHASE', date: start, amount: kopeks(debt), planned: false }])[0];
  const rates = {
    basis: value('basis') === 'ALL' ? ('ALL' as const) : ('EXCESS' as const),
    low: amount('low'),
    high: amount('high'),
    feeRate: Number(amount('feeRate')),
  };
  const cap = kopeks(BigInt(amount('cap')));
  const source = form.querySelector<HTMLSelectElement>('select[name=source]')?.selectedOptions[0]?.text;
  const strategy = value('strategy') as keyof typeof accountsRu.creditStrategies;
  const limit =
    value('interestMode') === 'LINKED'
      ? cap
      : value('interestMode') === 'CUSTOM' && f.getAll('interestApplies').includes('WITHDRAW')
        ? BigInt(amount('interestCap'))
        : undefined;
  return {
    grace:
      mode === 'MANUAL'
        ? 'Суммы и даты берём из выписки.'
        : f.getAll('eligible').includes('PURCHASE')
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
    fees: f.getAll('applies').includes('WITHDRAW')
      ? [cap > 0n ? cap : 100000n, cap + 1000000n].map((n) => (
          <div key={String(n)}>
            Снятие {rubles(String(n))} · комиссия {rubles(String(withdrawalFee(kopeks(n), cap, rates)))}
            {mode !== 'MANUAL' &&
              f.getAll('eligible').includes('WITHDRAW') &&
              limit !== undefined &&
              ' · в пределах льготы ' + rubles(String(n < limit ? n : limit))}
          </div>
        ))
      : 'Лимит не применяется к снятию наличных.',
    planning:
      value('planning') === 'ONLY'
        ? 'Покажем сроки без создания переводов.'
        : (value('planning') === 'AUTO' ? 'Запланируем перевод' : 'Предложим создать перевод') +
          (value('source') ? ' со счёта «' + source + '»' : ' после выбора счёта') +
          (value('planning') === 'AUTO' ? ' за ' + (value('leadDays') || 0) + ' дн. до срока' : ' в срок платежа') +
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
