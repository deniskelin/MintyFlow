import { CardMenu, sections, type Section } from './card-menu';
import { EditorForm } from './accounts';
import { descriptions, examples, Impact } from './card-examples';
import type { CreditPreview } from '@mintyflow/contracts';
import { useEffect, useRef } from 'react';
import { defaultDrawKind, hasInterestAllowance } from '@mintyflow/core';
import { FormSection } from './form-section';
import { useState, type FormEvent } from 'react';
import { type Account, SectionHeader, portfolioSections, today } from './accounts';
import { Dialog, kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { ManualLoans } from './manual-loans';
import { CardSummary, WithdrawalLimits } from './card-limits';
import { CardObligations } from './card-obligations';
import { CardTemplates } from './card-templates';
import { availableCredit } from './card-summary';
import { AlertFields, BalanceSpend, Bank, Costs, Warnings, warningLabels } from './bank';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { cardRu } from './card-ru';
import { Icon } from './ui';
import type { Portfolio } from './workspace';
import './credit.css';
import { DatePicker } from './date-picker';
import type { CreditPolicy, CreditReport as ContractCreditReport } from './contracts';
type Bill = { due: string; amount: string };
type Draw = CreditPolicy['draws'][number];
export type Policy = CreditPolicy;
export type CreditReport = ContractCreditReport;
type Props = {
  item: Portfolio;
  reload: () => void;
  date: string;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
};
type CardProps = Props & { card: Account; report?: CreditReport | undefined; close: () => void };
const label = (v: string) => v.split('-').reverse().join('.');
const money = (v: bigint) => rubles(String(v));
const debt = (card: Account) => (BigInt(card.balance) < 0n ? -BigInt(card.balance) : 0n);
const options = (items: Record<string, string>) =>
  Object.entries(items).map(([v, t]) => (
    <option key={v} value={v}>
      {t}
    </option>
  ));
function Money({ name, title, value = '0' }: { name: string; title: string; value?: string | undefined }) {
  return (
    <label>
      {title}
      <MoneyInput name={name} required defaultValue={rubles(value, false)} />
    </label>
  );
}
function OptionalAmount({
  name,
  title,
  value,
  enable,
}: {
  name: string;
  title: string;
  value: string;
  enable: string;
}) {
  const [active, toggle] = useState(value !== '0');
  return (
    <>
      <label className="credit-check">
        <input type="checkbox" checked={active} onChange={(e) => toggle(e.target.checked)} />
        {enable}
      </label>
      {active ? <Money name={name} title={title} value={value} /> : <input type="hidden" name={name} value="0" />}
    </>
  );
}
export function Settings({
  card,
  report,
  item,
  close,
  reload,
  section,
  back,
  exit,
  cancel,
  touch,
}: CardProps & { section: Section; cancel: () => void; touch: () => void; back: () => void; exit: () => void }) {
  const t = card.credit;
  const [mode, set] = useState(t?.mode ?? 'MANUAL'),
    [planning, plan] = useState(t?.planning ?? 'ONLY'),
    [strategy, choose] = useState(t?.strategy ?? 'GRACE');
  const independent = t?.interestLimit === 'LINKED' ? undefined : t?.interestLimit;
  const [interestMode, chooseLimit] = useState(
    independent ? 'CUSTOM' : t?.interestLimit === 'LINKED' ? 'LINKED' : 'NONE',
  );
  const [feePeriod, chooseFeePeriod] = useState(t?.period ?? 'MONTH');
  const [interestPeriod, chooseInterestPeriod] = useState(independent?.period ?? 'MONTH');
  const [recurring, setRecurring] = useState(!!t?.recurringDraw);
  function edit(next: typeof manual) {
    touch();
    setManual(next);
  }
  const [manual, setManual] = useState<
    { due: string; amount: string; minimum?: string | undefined; asOf?: string | undefined }[]
  >(
    (t?.manual ?? []).map((b) => ({
      ...b,
      amount: rubles(b.amount, false),
      ...(b.minimum === undefined ? {} : { minimum: rubles(b.minimum, false) }),
    })),
  );
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const sources = item.accounts.filter(
    (a) =>
      !a.archivedOn &&
      item.types.some(
        (type) => type.id === a.typeId && !['CREDIT', 'LOAN', 'BROKERAGE', 'RECEIVABLE'].includes(type.base),
      ),
  );
  const [revision, update] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const [sample, show] = useState<ReturnType<typeof examples>>();
  const [review, setReview] = useState<{ data: { accountLimit: string }; preview: CreditPreview }>();
  useEffect(() => {
    const el = form.current!;
    function refresh() {
      try {
        show(examples(el, mode));
      } catch {
        show(undefined);
      }
    }
    refresh();
    const observer = new MutationObserver(refresh);
    const start = el.querySelector('input[name=start]');
    if (start) observer.observe(start, { attributes: true, attributeFilter: ['value'] });
    return () => observer.disconnect();
  }, [mode, planning, strategy, interestMode, feePeriod, interestPeriod, revision]);
  async function apply() {
    if (!review) return;
    wait(true);
    try {
      await portfolioClient.saveCredit(item.id, card.id, review.data);
      await Promise.resolve(reload());
      close();
    } catch (err) {
      fail((err as Error).message);
      setReview(undefined);
      wait(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      v = Object.fromEntries(f) as Record<string, string>;
    try {
      wait(true);
      fail('');
      delete v.interestMode;
      const data = {
        ...t,
        ...v,
        mode,
        interestLimit:
          interestMode === 'NONE'
            ? undefined
            : interestMode === 'LINKED'
              ? 'LINKED'
              : {
                  start: v.interestStart,
                  period: interestPeriod,
                  days: Number(v.interestDays || 30),
                  cycle: Number(v.interestCycle || 30),
                  monthDay: Number(v.interestMonthDay || 1),
                  cap: kopecks(v.interestCap ?? ''),
                  applies: f.getAll('interestApplies'),
                  ...(v.interestReset
                    ? {
                        reset: v.interestReset,
                        used: v.interestReset === independent?.reset ? independent.used : '0',
                      }
                    : {}),
                },
        planning,
        strategy,
        period: feePeriod,
        days: Number(v.days || 30),
        monthDay: Number(v.monthDay || 1),
        cap: kopecks(v.cap ?? ''),
        paidCap: kopecks(v.paidCap ?? ''),
        feeRate: Number(kopecks(v.feeRate ?? '')),
        low: kopecks(v.low ?? ''),
        high: kopecks(v.high ?? ''),
        applies: f.getAll('applies'),
        reset: v.reset ?? t?.reset,
        used: v.reset !== t?.reset && v.reset ? '0' : t?.used,
        annual: Number(kopecks(v.annual ?? '')),
        interest: v.interest ? kopecks(v.interest) : '',
        alerts: f.getAll('alerts'),
        reminders: (v.reminders ?? '').split(',').filter(Boolean).map(Number),
        graceDays: (v.graceDays ?? '').split(',').filter(Boolean).map(Number),
        accountLimit: kopecks(v.accountLimit ?? rubles(card.limit, false)),
        revision: card.creditRevision,
        manual: manual
          .filter((b) => b.due)
          .map((b) => ({
            due: b.due,
            amount: kopecks(b.amount),
            ...(b.minimum ? { minimum: kopecks(b.minimum) } : {}),
            ...(b.asOf ? { asOf: b.asOf } : {}),
          })),
        targets: Object.fromEntries(
          Object.entries(v)
            .filter(([k, val]) => k.startsWith('target-') && val)
            .map(([k, val]) => [k.slice(7), val]),
        ),
        eligible: mode === 'MANUAL' ? t?.eligible : f.getAll('eligible'),
        cycle: Number(v.cycle || t?.cycle || 30),
        grace: Number(v.grace || t?.grace || 50),
        closingDay: Number(v.closingDay || t?.closingDay || 1),
        paymentDay: Number(v.paymentDay || t?.paymentDay || 11),
        minimum: kopecks(v.minimum ?? ''),
        rate: Number(kopecks(v.rate ?? '')),
        minimumCap: Number(kopecks(v.minimumCap ?? '')),
        minimumStep: kopecks(v.minimumStep ?? ''),
        percent: Number(kopecks(v.percent || '100')),
        fixed: kopecks(v.fixed || '0'),
        leadDays: Number(v.leadDays || 0),
        recurringDraw:
          recurring && v.recurringDestination
            ? { day: Number(v.recurringDay || 1), destination: v.recurringDestination }
            : null,
      };

      const preview = await portfolioClient.previewCredit(item.id, card.id, data);
      setReview({ data, preview });
      requestAnimationFrame(() =>
        form.current?.closest('dialog')?.querySelector<HTMLElement>('.card-impact h2')?.focus(),
      );
      wait(false);
    } catch (err) {
      fail((err as Error).message);
      wait(false);
    }
  }
  const manualRows = (
    <>
      {manual.map((b, i) => (
        <div key={i} className="credit-pair">
          <label>
            {accountsRu.creditDue}
            <DatePicker
              required
              name={'due' + i}
              value={b.due}
              onChange={(next) => edit(manual.map((m, j) => (j === i ? { ...m, due: next } : m)))}
              ariaLabel={accountsRu.creditDue}
            />
          </label>
          <label>
            {'Сумма по выписке, ₽'}
            <MoneyInput
              name={'bill' + i}
              required
              value={b.amount}
              onValueChange={(amount) => edit(manual.map((m, j) => (j === i ? { ...m, amount } : m)))}
            />
          </label>
          <label>
            {accountsRu.cardMinimum}
            <MoneyInput
              name={'min' + i}
              value={b.minimum ?? ''}
              onValueChange={(minimum) => edit(manual.map((m, j) => (j === i ? { ...m, minimum } : m)))}
            />
          </label>
          <button
            className="plain icon-button"
            type="button"
            aria-label={accountsRu.deleteBill}
            title={accountsRu.deleteBill}
            onClick={() => edit(manual.filter((_, j) => j !== i))}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      ))}
      <button type="button" className="secondary" onClick={() => edit([...manual, { due: '', amount: '0' }])}>
        {accountsRu.addBill}
      </button>
    </>
  );
  return (
    <Dialog
      className="account-settings"
      title={review ? 'Проверка условий' : sections[section]}
      description={card.name}
      close={() => {
        if (!busy) exit();
      }}
      initialFocus=".credit-form > details[open] > summary"
      size="md"
    >
      {review && (
        <div>
          {review.data.accountLimit !== card.limit && (
            <p>
              Кредитный лимит · {rubles(card.limit)} → {rubles(review.data.accountLimit)}
            </p>
          )}
          <Impact preview={review.preview} previous={report} />
          <div className="account-buttons">
            <button className="secondary" disabled={busy} onClick={() => setReview(undefined)}>
              Вернуться к условиям
            </button>
            <button disabled={busy} onClick={apply}>
              Применить
            </button>
          </div>
        </div>
      )}
      <div hidden={!!review} inert={!!review}>
        <form onChange={() => update((n) => n + 1)} ref={form} className="credit-form" onSubmit={submit}>
          <button type="button" className="plain" onClick={back} disabled={busy}>
            ← Настройки счёта
          </button>
          {t && (
            <FormSection title={sections.limit} expanded={section === 'limit'}>
              <Money name="accountLimit" title="Кредитный лимит, ₽" value={card.limit} />
              <small>
                Укажите общую сумму, которую одобрил банк. Изменение лимита влияет на доступный кредит и плановые
                снятия. Долг останется прежним.
              </small>
            </FormSection>
          )}
          <FormSection title={sections.grace} expanded={section === 'grace'}>
            <label>
              {'С какой даты учитывать условия'}
              <DatePicker
                name="start"
                onChange={touch}
                min={card.opening}
                defaultValue={t?.start ?? card.opening}
                required
                ariaLabel={'С какой даты учитывать условия'}
              />
            </label>
            <fieldset className="card-modes">
              <legend>Как банк определяет срок погашения?</legend>
              {(Object.keys(descriptions) as Policy['mode'][]).map((k) => (
                <label key={k} className="credit-check">
                  <input type="radio" name="mode" value={k} checked={mode === k} onChange={() => set(k)} />
                  <span>
                    {k === 'MANUAL' ? 'По выписке банка' : accountsRu.creditModes[k]}
                    <small>{descriptions[k]}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            {mode === 'MANUAL' ? (
              <>
                {!manual.length && <p>Срок не указан. Добавьте платёж, если у вас есть выписка.</p>}
                {manualRows}
              </>
            ) : (
              <>
                {mode === 'CYCLE' && (
                  <label>
                    {'Продолжительность расчётного периода, дней'}
                    <input type="number" name="cycle" min="1" max="366" required defaultValue={t?.cycle ?? 30} />
                  </label>
                )}
                {mode === 'CALENDAR' && (
                  <>
                    <label>
                      {accountsRu.creditClosingDay}
                      <input
                        type="number"
                        name="closingDay"
                        min="1"
                        max="31"
                        required
                        defaultValue={t?.closingDay ?? 1}
                      />
                    </label>
                    <label>
                      {accountsRu.creditPaymentDay}
                      <input
                        type="number"
                        name="paymentDay"
                        min="1"
                        max="31"
                        required
                        defaultValue={t?.paymentDay ?? 11}
                      />
                    </label>
                  </>
                )}
                {mode !== 'CALENDAR' && (
                  <label>
                    {'Продолжительность льготы, дней'}
                    <input type="number" name="grace" min="1" max="730" required defaultValue={t?.grace ?? 50} />
                  </label>
                )}
                <strong>На какие операции действует льгота?</strong>
                {Object.entries(ru.creditKinds).map(([k, title]) => (
                  <label className="credit-check" key={k}>
                    <input
                      type="checkbox"
                      name="eligible"
                      value={k}
                      defaultChecked={(t?.eligible ?? ['PURCHASE']).includes(k)}
                    />
                    {title}
                  </label>
                ))}
                <FormSection title={accountsRu.manualObligations}>{manualRows}</FormSection>
              </>
            )}

            <p className="card-example">{sample?.grace}</p>
          </FormSection>
          <FormSection title={sections.minimum} expanded={section === 'minimum'}>
            <small>
              Банк рассчитывает долю долга и сравнивает её с минимальной суммой. Платёж ограничен суммой
              обязательства.
            </small>
            <Money name="rate" title="Процент от задолженности, %" value={String(t?.rate ?? 500)} />
            <Money name="minimum" title="Минимальная сумма платежа, ₽" value={t?.minimum} />
            <FormSection title="Дополнительные условия">
              <OptionalAmount
                name="minimumCap"
                enable="Ограничить долю долга до применения минимума"
                title="Максимальная доля долга, %"
                value={String(t?.minimumCap ?? 0)}
              />
              <OptionalAmount
                name="minimumStep"
                enable="Округлять платёж вверх"
                title="Шаг округления, ₽"
                value={t?.minimumStep ?? '0'}
              />
            </FormSection>
            <p className="card-example">Примеры для одного платежа · {sample?.minimum}</p>
          </FormSection>
          <FormSection title={sections.interest} expanded={section === 'interest'}>
            <Money name="annual" title={accountsRu.annualRate} value={String(t?.annual ?? 0)} />
            <label>
              {accountsRu.interestCorrection}
              <MoneyInput name="interest" defaultValue={t?.interest ? rubles(t.interest, false) : ''} />
            </label>
            <small>{accountsRu.interestHint}</small>
          </FormSection>
          <FormSection title={accountsRu.drawLimits} expanded={section === 'fees'}>
            <small>
              Выберите операции, которые расходуют общий бесплатный лимит. При превышении банк может взять комиссию
              со всей суммы или только с разницы.
            </small>
            <Money title={accountsRu.drawCap} name="cap" value={t?.cap} />
            <Money title={accountsRu.drawPaidCap} name="paidCap" value={t?.paidCap} />
            {['WITHDRAW', 'TRANSFER'].map((k) => (
              <label key={k} className="credit-check">
                <input
                  name="applies"
                  type="checkbox"
                  value={k}
                  defaultChecked={(t?.applies ?? ['WITHDRAW']).includes(k)}
                />
                {ru.creditKinds[k as 'WITHDRAW' | 'TRANSFER']}
              </label>
            ))}
            <label>
              {accountsRu.drawPeriod}
              <select
                name="period"
                value={feePeriod}
                onChange={(e) => chooseFeePeriod(e.target.value as Policy['period'])}
              >
                {options(accountsRu.drawPeriods)}
              </select>
            </label>
            {feePeriod === 'MONTH_DAY' && (
              <label>
                {accountsRu.drawMonthDay}
                <input name="monthDay" type="number" min="1" max="31" required defaultValue={t?.monthDay ?? 1} />
              </label>
            )}
            <label hidden={feePeriod !== 'DAYS'}>
              {accountsRu.drawDays}
              <input name="days" type="number" min="1" defaultValue={t?.days ?? 30} />
            </label>
            <label>
              {accountsRu.drawReset}
              <DatePicker
                name="reset"
                onChange={touch}
                defaultValue={t?.reset}
                clearable
                ariaLabel={accountsRu.drawReset}
              />
            </label>
            <label>
              {'На какую сумму начисляется комиссия'}
              <select name="basis" defaultValue={t?.basis}>
                {options(accountsRu.drawBases)}
              </select>
            </label>
            <Money title={accountsRu.drawRate} name="feeRate" value={String(t?.feeRate ?? 0)} />
            <Money name="low" title={accountsRu.drawLow} value={t?.low} />
            <OptionalAmount
              name="high"
              title="Максимальная комиссия, ₽"
              value={t?.high ?? '0'}
              enable="Ограничить максимальную комиссию"
            />
            <div className="card-example">
              Примеры при полном бесплатном лимите без учёта доступного кредита{sample?.fees}
            </div>
          </FormSection>
          <FormSection title={accountsRu.interestLimit} expanded={section === 'allowance'}>
            <small>Даже за снятие без комиссии банк может начислить проценты. Проверьте льготу отдельно.</small>
            <label>
              {accountsRu.interestLimitMode}
              <select name="interestMode" value={interestMode} onChange={(e) => chooseLimit(e.target.value)}>
                {options(accountsRu.interestLimits)}
              </select>
            </label>
            <small>{accountsRu.interestLimitHint}</small>
            {interestMode === 'CUSTOM' && (
              <>
                <Money name="interestCap" title={accountsRu.interestCap} value={independent?.cap} />
                {(['WITHDRAW', 'TRANSFER'] as const).map((k) => (
                  <label key={k} className="credit-check">
                    <input
                      type="checkbox"
                      name="interestApplies"
                      value={k}
                      defaultChecked={(independent?.applies ?? ['WITHDRAW']).includes(k)}
                    />
                    {ru.creditKinds[k]}
                  </label>
                ))}
                <label>
                  {accountsRu.drawPeriod}
                  <select
                    name="interestPeriod"
                    value={interestPeriod}
                    onChange={(e) => chooseInterestPeriod(e.target.value as Policy['period'])}
                  >
                    {options(accountsRu.drawPeriods)}
                  </select>
                </label>
                {interestPeriod === 'MONTH_DAY' && (
                  <label>
                    {accountsRu.drawMonthDay}
                    <input
                      name="interestMonthDay"
                      type="number"
                      min="1"
                      max="31"
                      required
                      defaultValue={independent?.monthDay ?? 1}
                    />
                  </label>
                )}
                <label>
                  {'С какой даты учитывать условия'}
                  <DatePicker
                    name="interestStart"
                    onChange={touch}
                    required
                    min={card.opening}
                    defaultValue={independent?.start ?? t?.start ?? card.opening}
                    ariaLabel={'С какой даты учитывать условия'}
                  />
                </label>
                <label hidden={interestPeriod !== 'DAYS'}>
                  {accountsRu.drawDays}
                  <input
                    name="interestDays"
                    type="number"
                    min="1"
                    max="3660"
                    defaultValue={independent?.days ?? 30}
                  />
                </label>
                <label hidden={interestPeriod !== 'CYCLE'}>
                  {'Продолжительность расчётного периода, дней'}
                  <input
                    name="interestCycle"
                    type="number"
                    min="1"
                    max="366"
                    defaultValue={independent?.cycle ?? t?.cycle ?? 30}
                  />
                </label>
                <label>
                  {accountsRu.drawReset}
                  <DatePicker
                    name="interestReset"
                    onChange={touch}
                    defaultValue={independent?.reset}
                    clearable
                    ariaLabel={accountsRu.drawReset}
                  />
                </label>
              </>
            )}
          </FormSection>
          <FormSection title={sections.planning} expanded={section === 'planning'}>
            <small>
              Автоматический режим добавляет переводы в календарь. В режиме предложения вы сами подтверждаете
              создание. Просмотр показывает только сроки.
            </small>
            <label>
              {accountsRu.creditPayment}
              <select name="planning" value={planning} onChange={(e) => plan(e.target.value as Policy['planning'])}>
                {options(accountsRu.creditPlans)}
              </select>
            </label>
            {planning !== 'ONLY' && (
              <label>
                {accountsRu.creditSource}
                <select name="source" required defaultValue={t?.source ?? ''}>
                  <option value="">{ru.noAccount}</option>
                  {sources.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {'Какую сумму погашать'}
              <select
                name="strategy"
                value={strategy}
                onChange={(e) => choose(e.target.value as Policy['strategy'])}
              >
                {options(accountsRu.creditStrategies)}
              </select>
            </label>
            {strategy === 'PERCENT' && (
              <Money name="percent" title={accountsRu.cardPercent} value={String(t?.percent ?? 10000)} />
            )}
            {strategy === 'FIXED' && <Money name="fixed" title={accountsRu.cardFixed} value={t?.fixed} />}
            <label>
              {'За сколько дней до срока планировать платёж'}
              <input type="number" name="leadDays" min="0" max="730" defaultValue={t?.leadDays ?? 0} />
            </label>
            <label>
              {accountsRu.paymentDue}
              <DatePicker
                name="paymentDue"
                onChange={touch}
                defaultValue={t?.paymentDue}
                clearable
                ariaLabel={accountsRu.paymentDue}
              />
            </label>
            <p className="card-example">{sample?.planning}</p>
            {!!report?.payments.length && (
              <FormSection title={accountsRu.distribution}>
                {report.payments.map((p) => (
                  <label key={p.group}>
                    {label(p.date)} · {rubles(p.amount)}
                    <select name={'target-' + p.group} defaultValue={t?.targets[p.group] ?? ''}>
                      <option value="">{accountsRu.byDeadline}</option>
                      {report.bills.map((b) => (
                        <option value={b.due} key={b.due}>
                          {label(b.due)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </FormSection>
            )}
          </FormSection>
          <FormSection title={accountsRu.recurringDrawTitle} expanded={section === 'recurring'}>
            <small>
              После полного погашения в срок запланируем снятие в пределах доступного кредита и обоих бесплатных
              лимитов.
            </small>
            <label className="credit-check">
              <input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
              {accountsRu.recurringDrawEnable}
            </label>
            {recurring && (
              <>
                <label>
                  {accountsRu.recurringDrawDestination}
                  <select name="recurringDestination" required defaultValue={t?.recurringDraw?.destination ?? ''}>
                    <option value="">{ru.noAccount}</option>
                    {sources.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {accountsRu.recurringDrawDay}
                  <input
                    type="number"
                    name="recurringDay"
                    min="1"
                    max="31"
                    required
                    defaultValue={t?.recurringDraw?.day ?? t?.monthDay ?? 18}
                  />
                </label>
                <small>{accountsRu.recurringDrawHint}</small>
              </>
            )}
          </FormSection>
          <FormSection title={sections.alerts} expanded={section === 'alerts'}>
            <small>Выберите события и укажите, за сколько дней напоминать о них.</small> <AlertFields policy={t} />
          </FormSection>
          {error && <p role="alert">{error}</p>}
          <div className="account-buttons">
            <button className="secondary" type="button" disabled={busy} onClick={cancel}>
              Отмена
            </button>
            <button disabled={busy}>Проверить изменения</button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
function Withdrawals({ card, item, report, reload }: Omit<CardProps, 'close' | 'date'> & { report: CreditReport }) {
  const t = card.credit!;
  const [group, pick] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const current = t.draws?.find((d) => d.group === group);
  const links = report.links;
  const [kind, set] = useState<Draw['kind']>('FIXED'),
    [condition, choose] = useState<Draw['condition']>('FULL');
  function select(id: string) {
    const d = t.draws?.find((d) => d.group === id);
    pick(id);
    set(d?.kind ?? defaultDrawKind(t));
    choose(d?.condition ?? 'FULL');
    fail('');
  }
  async function save(form?: FormData) {
    const draws = (t.draws ?? []).filter((d) => d.group !== group);
    try {
      wait(true);
      if (form) {
        const v = Object.fromEntries(form) as Record<string, string>;
        draws.push({
          group,
          kind,
          condition,
          offset: Number(v.offset || 0),
          date: v.date,
          destination: v.destination ?? '',
          value: kopecks(v.value || '0'),
          threshold: kopecks(v.threshold || '0'),
          applyFee: !!v.applyFee,
        });
      }
      await portfolioClient.saveCredit(item.id, card.id, {
        ...t,
        draws,
        revision: card.creditRevision,
      });
      pick('');
      reload();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <WithdrawalLimits card={card} report={report} />
      {report.draws.map((d) => (
        <div key={d.group + d.date} className="plan-info">
          {accountsRu.drawTitle} · {label(d.date)} · {rubles(d.value)}
          <br />
          {accountsRu.drawPrice} · {rubles(d.fee)}
          {d.blocked && (
            <p role="alert">
              {accountsRu.drawBlocked}
              {t.alerts?.includes('BLOCK') && '. ' + accountsRu.drawConditionHint}
            </p>
          )}
        </div>
      ))}
      {!!links.length && !item.archived && item.role !== 'VIEWER' && (
        <button className="secondary" onClick={() => select(links[0]!.group)}>
          {accountsRu.drawLink}
        </button>
      )}
      {group && (
        <Dialog close={() => pick('')}>
          <form
            className="operation-form credit-form"
            key={group}
            onSubmit={(e) => {
              e.preventDefault();
              void save(new FormData(e.currentTarget));
            }}
          >
            <h2>{accountsRu.drawTitle}</h2>
            <label>
              {accountsRu.drawPayment}
              <select value={group} onChange={(e) => select(e.target.value)}>
                {links.map((p) => (
                  <option key={p.group} value={p.group}>
                    {label(p.date)} · {rubles(p.amount)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {accountsRu.drawTarget}
              <select name="destination" required defaultValue={current?.destination ?? t.source ?? ''}>
                {item.accounts
                  .filter(
                    (a) =>
                      !a.archivedOn &&
                      item.types.some(
                        (type) =>
                          type.id === a.typeId &&
                          !['CREDIT', 'LOAN', 'BROKERAGE', 'RECEIVABLE'].includes(type.base),
                      ),
                  )
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {accountsRu.drawWhen}
              <input type="number" name="offset" min="0" max="730" defaultValue={current?.offset ?? 7} />
            </label>
            <label>
              {accountsRu.drawFixed}
              <DatePicker name="date" defaultValue={current?.date} clearable ariaLabel={accountsRu.drawFixed} />
            </label>
            <label>
              {accountsRu.drawRule}
              <select name="kind" value={kind} onChange={(e) => set(e.target.value as Draw['kind'])}>
                {Object.entries(accountsRu.drawTypes).map(([key, title]) =>
                  key === 'PAYMENT' && current?.kind !== 'PAYMENT' ? null : (
                    <option
                      key={key}
                      value={key}
                      disabled={
                        (key === 'BOTH' && defaultDrawKind(t) !== 'BOTH') ||
                        (key === 'INTEREST_FREE' && !hasInterestAllowance(t))
                      }
                    >
                      {title}
                    </option>
                  ),
                )}
              </select>
            </label>
            {defaultDrawKind(t) !== 'BOTH' && <small>{accountsRu.drawUnknownLimits}</small>}
            {(kind === 'BOTH' || kind === 'INTEREST_FREE') && <small>{cardRu.drawGraceHint}</small>}
            {['PERCENT', 'FIXED'].includes(kind) && (
              <Money
                name="value"
                title={kind === 'PERCENT' ? accountsRu.drawPercent : ru.opAmount}
                value={current?.value}
              />
            )}
            <label>
              {accountsRu.drawCheck}
              <select value={condition} onChange={(e) => choose(e.target.value as Draw['condition'])}>
                {options(accountsRu.drawChecks)}
              </select>
            </label>
            {condition === 'AMOUNT' && (
              <Money name="threshold" title={accountsRu.drawThreshold} value={current?.threshold} />
            )}
            <label className="credit-check">
              <input type="checkbox" name="applyFee" defaultChecked={current?.applyFee ?? true} />
              {accountsRu.drawFee}
            </label>
            {error && <p role="alert">{error}</p>}
            <button disabled={busy}>{ru.save}</button>
            {current && (
              <button className="plain" type="button" disabled={busy} onClick={() => save()}>
                {accountsRu.drawUnlink}
              </button>
            )}
          </form>
        </Dialog>
      )}
    </>
  );
}
export function CreditCards(props: Props) {
  const { item, date, reload, open = true, onToggle } = props;
  const section = portfolioSections.credits;
  const cards = item.accounts.filter(
    (a) => !a.archivedOn && item.types.some((t) => t.id === a.typeId && t.base === 'CREDIT'),
  );
  const [id, select] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const loans = item.accounts.filter(
    (a) => !a.archivedOn && item.types.some((t) => t.id === a.typeId && ['LOAN', 'RECEIVABLE'].includes(t.base)),
  );
  if (!cards.length && !loans.length) return null;
  const current = cards.find((a) => a.id === id);
  const editable = !item.archived && item.role !== 'VIEWER';
  const total = cards.reduce((sum, c) => sum + debt(c), 0n),
    available = cards.reduce((sum, c) => sum + availableCredit(c), 0n);
  const next = item.credits
    .flatMap((r) => r.bills)
    .filter((b) => b.due >= date && Date.parse(b.due) - Date.parse(date) <= 30 * 86400000)
    .reduce((sum, b) => sum + BigInt(b.amount) - BigInt(b.paid), 0n);
  const warnings = [
    ...item.credits.flatMap((report) => {
      const card = cards.find((entry) => entry.id === report.id);
      return card ? warningLabels(card, item, report) : [];
    }),
  ];
  if (
    loans.length > 0 &&
    item.rows.some(
      (row) =>
        row.transfer === 'LOAN_PAYMENT' && !row.actual && row.date < today() && BigInt(row.outstanding) !== 0n,
    )
  )
    warnings.push(accountsRu.loanOverdueSummary);
  const uniqueWarnings = [...new Set(warnings)];
  const warning =
    !open && uniqueWarnings.length > 0 ? (
      <p className="portfolio-section-warning" role="status">
        <Icon name="warning" size={18} />
        <span>{uniqueWarnings.join(' · ')}</span>
      </p>
    ) : undefined;
  async function offer(card: Account, bill: Bill) {
    try {
      wait(true);
      await portfolioClient.createTransfer({
        from: card.credit?.source,
        to: card.id,
        amount: bill.amount,
        date: bill.due,
        transfer: 'REPAY',
      });
      reload();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="sheet cards" id={section} aria-labelledby={section + '-heading'}>
      <SectionHeader
        id={section}
        title={loans.length ? accountsRu.debtsTitle : accountsRu.cardsTitle}
        open={open}
        onToggle={onToggle}
        warning={warning}
      />
      <div id={section + '-content'} className="portfolio-section-body" hidden={!open}>
        <ManualLoans item={item} date={date} loans={loans} reload={reload} />
        {cards.length > 0 && (
          <>
            {loans.length > 0 && <h3>{accountsRu.cardsTitle}</h3>}
            <div className="card-stats">
              <span>
                {accountsRu.cardDebt}
                <strong>{money(total)}</strong>
              </span>
              <span>
                {accountsRu.cardAvailable}
                <strong>{money(available)}</strong>
              </span>
              <span>
                {accountsRu.cardNext}
                <strong>{money(next)}</strong>
              </span>
            </div>
            <CardSummary items={[item]} />
            {cards.map((card) => {
              const report = item.credits.find((r) => r.id === card.id),
                openBills = report?.bills.filter((b) => BigInt(b.paid) < BigInt(b.amount));
              const usage = card.limit === '0' ? null : Number((debt(card) * 100n) / BigInt(card.limit));
              return (
                <article key={card.id}>
                  <div className="credit-card-overview">
                    <div className="credit-card-head">
                      <div className="credit-card-identity">
                        <strong>
                          {card.name} · {money(debt(card))}
                        </strong>
                        <small>
                          {accountsRu.cardUsage} · {usage === null ? '—' : usage + '%'} · {rubles(card.limit)}
                        </small>
                      </div>
                      {editable && (
                        <FormSection actions>
                          <button className="secondary" onClick={() => select(card.id)}>
                            {accountsRu.creditSettings}
                          </button>
                        </FormSection>
                      )}
                    </div>
                    <div className="credit-usage-meter" aria-hidden="true">
                      <span style={{ width: `${usage === null ? 0 : Math.min(100, Math.max(0, usage))}%` }} />
                    </div>
                  </div>
                  {report && (
                    <CardObligations
                      card={card}
                      report={report}
                      item={item}
                      reload={reload}
                      busy={busy}
                      offer={offer}
                    />
                  )}
                  {report && !openBills?.length && <p>{accountsRu.cardNoBills}</p>}
                  {report && <Withdrawals card={card} report={report} item={item} reload={reload} />}
                  {report && (
                    <>
                      <Warnings card={card} item={item} report={report} />
                      <div className="credit-tools">
                        <Bank card={card} report={report} item={item} reload={reload} />
                        <BalanceSpend card={card} report={report} item={item} reload={reload} />
                      </div>
                      <Costs reports={[report]} date={date} />
                    </>
                  )}
                  {card.credit && (
                    <details className="terms-summary">
                      <summary>Условия карты</summary>
                      <CardMenu card={card} />
                      {editable && (
                        <button className="secondary" onClick={() => select(card.id)}>
                          Изменить условия
                        </button>
                      )}
                    </details>
                  )}
                  {editable && <CardTemplates card={card} portfolioId={item.id} reload={reload} />}
                </article>
              );
            })}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      {current && (
        <EditorForm
          {...props}
          all={[item]}
          editor={{ kind: 'account', existing: current }}
          initial="grace"
          close={() => select('')}
        />
      )}
    </section>
  );
}
