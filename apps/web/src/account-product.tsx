import { useState } from 'react';
import type { Account, ProductTerms } from './contracts';
import { kopecks, rubles } from './finance';
import { DatePicker } from './date-picker';
import { MoneyInput } from './money-input';

export const productLabels: Partial<Record<Account['base'], string>> = {
  DEBIT: 'Обслуживание карты',
  SAVINGS: 'Ставка и начисление процентов',
  DEPOSIT: 'Срок и проценты по вкладу',
  BROKERAGE: 'Оценка активов',
};
const displayDate = (s: string) => s.split('-').reverse().join('.');
const pct = (bp: number) => String(bp / 100).replace('.', ',') + '% годовых';
export function productSummary(account: Account) {
  const t = account.productTerms;
  if (!t) return 'Условия не заданы';
  switch (t.base) {
    case 'DEBIT':
      return t.fee === '0' ? 'Бесплатно' : rubles(t.fee) + (t.period === 'MONTH' ? ' в месяц' : ' в год');
    case 'BROKERAGE':
      return (
        (t.method === 'MARKET' ? 'Рыночная стоимость · ' : 'Цена покупки · ') +
        rubles(t.method === 'MARKET' ? t.market : t.cost) +
        ' на ' +
        displayDate(t.asOf)
      );
    case 'SAVINGS':
      return pct(t.annualBp) + (t.method === 'DAILY' ? ' · на ежедневный остаток' : ' · на минимальный остаток');
    case 'DEPOSIT':
      return pct(t.annualBp) + ' · до ' + displayDate(t.maturity) + (t.renew ? ' · продление' : '');
  }
}
export function readProduct(account: Account, v: Record<string, string>): ProductTerms | null {
  if (v.clearTerms) return null;
  const base = account.base;
  if (base === 'DEBIT')
    return {
      base,
      fee: kopecks(v.fee ?? ''),
      period: v.period === 'YEAR' ? 'YEAR' : 'MONTH',
      waiver: v.waiver?.trim() ?? '',
    };
  if (base === 'BROKERAGE')
    return {
      base,
      method: v.method === 'COST' ? 'COST' : 'MARKET',
      market: kopecks(v.market ?? ''),
      cost: kopecks(v.cost ?? ''),
      asOf: v.asOf ?? '',
    };
  const annualBp = Number(kopecks(v.annual ?? ''));
  if (annualBp > 100000) throw Error('Укажите ставку до 1 000% годовых.');
  const compound = !!v.compound;
  if (base === 'SAVINGS') return { base, annualBp, compound, method: v.method === 'MINIMUM' ? 'MINIMUM' : 'DAILY' };
  if (base === 'DEPOSIT') {
    if (!v.maturity || v.maturity <= account.opening)
      throw Error('Дата окончания должна быть позже открытия вклада.');
    return { base, annualBp, compound, maturity: v.maturity, renew: !!v.renew };
  }
  throw Error('Для этого счёта нет условий.');
}

// Estimate with a fixed principal, using actual days and a 365-day year.
function estimate(balance: string, bp: number, start: string, end: string, compound: boolean) {
  let amount = BigInt(balance);
  const day = 86400000;
  const stop = Date.parse(end);
  for (let cursor = Date.parse(start); cursor < stop;) {
    const d = new Date(cursor);
    const until = compound ? Math.min(stop, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) : stop;
    const days = BigInt((until - cursor) / day);
    amount += (amount * BigInt(bp) * days + 1825000n) / 3650000n;
    cursor = until;
  }
  return rubles(String(amount - BigInt(balance)));
}
export function ProductFields({ account, date, changed }: { account: Account; date: string; changed: () => void }) {
  const t = account.productTerms;
  const [clear, reset] = useState(false);
  const [end, setEnd] = useState(t?.base === 'DEPOSIT' ? t.maturity : '');
  const [compound, setCompound] = useState(!!(t && 'compound' in t && t.compound));
  const [annual, rate] = useState(t && 'annualBp' in t ? rubles(String(t.annualBp), false) : '');
  const [fee, setFee] = useState(t?.base === 'DEBIT' ? rubles(t.fee, false) : '0');
  const [period, periodSet] = useState(t?.base === 'DEBIT' ? t.period : 'MONTH');
  const [cost, setCost] = useState(t?.base === 'BROKERAGE' ? rubles(t.cost, false) : '');
  const [market, setMarket] = useState(t?.base === 'BROKERAGE' ? rubles(t.market, false) : '');
  const [method, setMethod] = useState(t?.base === 'BROKERAGE' ? t.method : 'MARKET');
  const deposit = account.base === 'DEPOSIT';
  const horizon = deposit ? end : new Date(Date.parse(date) + 30 * 86400000).toISOString().slice(0, 10);
  function example() {
    try {
      if (account.base === 'DEBIT')
        return (
          'За год до применения льгот · ' + rubles(String(BigInt(kopecks(fee)) * (period === 'YEAR' ? 1n : 12n)))
        );
      if (account.base === 'BROKERAGE')
        return (
          'Оценка · ' +
          rubles(kopecks(method === 'MARKET' ? market : cost)) +
          ' · Изменение стоимости ' +
          rubles(String(BigInt(kopecks(market)) - BigInt(kopecks(cost))))
        );
      if (BigInt(account.balance) <= 0n) return 'Для оценки процентов нужен положительный остаток.';
      if (!horizon || horizon <= date) return 'Выберите будущую дату окончания для расчёта.';
      const bp = Number(kopecks(annual));
      if (bp > 100000 || Number(horizon.slice(0, 4)) - Number(date.slice(0, 4)) > 100)
        return 'Проверьте ставку и срок. Горизонт оценки — до 100 лет.';
      return (
        'Проценты с ' +
        displayDate(date) +
        ' до ' +
        displayDate(horizon) +
        ' при постоянном остатке · ' +
        estimate(account.balance, bp, date, horizon, compound) +
        '. В расчёте 365 дней в году, без налогов.'
      );
    } catch {
      return 'Заполните суммы для расчёта.';
    }
  }
  return (
    <>
      {t && (
        <label className="toggle">
          <input type="checkbox" name="clearTerms" checked={clear} onChange={(e) => reset(e.target.checked)} />
          Удалить сохранённые условия
        </label>
      )}
      {!clear && (
        <>
          {account.base === 'DEBIT' ? (
            <>
              <label>
                Плата за обслуживание, ₽<MoneyInput name="fee" value={fee} onValueChange={setFee} required />
              </label>
              <label>
                Периодичность
                <select
                  name="period"
                  value={period}
                  onChange={(e) => periodSet(e.target.value === 'YEAR' ? 'YEAR' : 'MONTH')}
                >
                  <option value="MONTH">Раз в месяц</option>
                  <option value="YEAR">Раз в год</option>
                </select>
              </label>
              <label>
                Когда обслуживание бесплатно
                <input name="waiver" maxLength={300} defaultValue={t?.base === 'DEBIT' ? t.waiver : ''} />
              </label>
            </>
          ) : account.base === 'BROKERAGE' ? (
            <>
              <label>
                Как оценивать активы
                <select
                  name="method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value === 'COST' ? 'COST' : 'MARKET')}
                >
                  <option value="MARKET">По рыночной стоимости</option>
                  <option value="COST">По цене покупки</option>
                </select>
              </label>
              <label>
                Сумма покупки, ₽<MoneyInput required name="cost" value={cost} onValueChange={setCost} />
              </label>
              <label>
                Рыночная стоимость, ₽<MoneyInput required name="market" value={market} onValueChange={setMarket} />
              </label>
              <label>
                Дата оценки
                <DatePicker
                  name="asOf"
                  ariaLabel="Дата оценки"
                  required
                  min={account.opening}
                  defaultValue={t?.base === 'BROKERAGE' ? t.asOf : date}
                  onChange={changed}
                />
              </label>
            </>
          ) : (
            <>
              <label>
                Годовая ставка, %<MoneyInput name="annual" value={annual} onValueChange={rate} required />
              </label>
              {deposit ? (
                <>
                  <label>
                    Дата окончания
                    <DatePicker
                      name="maturity"
                      ariaLabel="Дата окончания"
                      value={end}
                      required
                      min={account.opening}
                      onChange={(v) => {
                        setEnd(v);
                        changed();
                      }}
                    />
                  </label>
                  <label className="toggle">
                    <input type="checkbox" name="renew" defaultChecked={t?.base === 'DEPOSIT' && t.renew} />
                    Банк автоматически продлевает вклад
                  </label>
                </>
              ) : (
                <label>
                  На какой остаток начисляются проценты
                  <select name="method" defaultValue={t?.base === 'SAVINGS' ? t.method : 'DAILY'}>
                    <option value="DAILY">На ежедневный</option>
                    <option value="MINIMUM">На минимальный за месяц</option>
                  </select>
                </label>
              )}
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={compound}
                  onChange={(e) => setCompound(e.target.checked)}
                  name="compound"
                />
                Добавлять проценты к остатку в конце каждого месяца
              </label>
            </>
          )}
          <div className="card-example" role="status">
            {example()}
          </div>
          <small>Это справочный расчёт по вашим условиям. Он не меняет баланс, прогноз и операции в журнале.</small>
        </>
      )}
    </>
  );
}
