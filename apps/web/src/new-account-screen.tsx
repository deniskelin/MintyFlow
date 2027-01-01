import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { formValues } from './api';
import { CreditModeChoices, ForecastFields, RuleFields } from './account-rules';
import { accountsRu } from './accounts-ru';
import { BankSelect } from './account-shared';
import { DatePicker } from './date-picker';
import { isAppearancePickerTarget, isFormDirty, kopecks } from './finance';
import { IconPicker, useAppearance } from './icon-picker';
import { MoneyInput } from './money-input';
import { offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import { portfolioClient } from './portfolio-client';
import { ru } from './ru';
import { currencyRu, rateInput } from './currency-ru';
import { useAppRouter } from './routing/app-router';
import { pathWithHash } from './routing/screen-url';
import type { Portfolio } from './workspace';

const flagKeys = ['free', 'savings', 'net'] as const;
const currencyBases = ['DEBIT', 'CASH', 'SAVINGS', 'BROKERAGE'];

export function NewAccountScreen({
  item,
  date,
  baseParam,
  onCreated,
}: {
  item: Portfolio;
  date: string;
  baseParam: string | null;
  onCreated: (accountId: string) => Promise<void> | void;
}) {
  const router = useAppRouter();
  const appearance = useAppearance(undefined, false, 'account');
  const initial = item.types.find((type) => type.base === (baseParam === 'LOAN' ? 'LOAN' : 'DEBIT') && !type.name);
  const [typeId, setType] = useState(initial?.id ?? '');
  const [currency, setCurrency] = useState('RUB');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const name = useRef<HTMLInputElement>(null);
  const selected = item.types.find((type) => type.id === typeId);
  const blocked = offlineBlocked('saveAccount', !!offlineRuntimeSnapshot());
  const needsChoice = !selected;

  useLayoutEffect(() => {
    name.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    router.setDirty(isFormDirty(dirty, appearance.changed) && !busy);
  }, [dirty, appearance.changed, busy, router.setDirty]);
  useEffect(
    () => () => {
      router.setDirty(false);
    },
    [router.setDirty],
  );

  function chooseType(next: string) {
    setType(next);
    setDirty(true);
    setError('');
    if (baseParam !== null) {
      router.replace(pathWithHash(`/accounts/${item.id}/new`, router.hash), { guard: false });
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || blocked || !selected) return;
    const values = formValues(new FormData(event.currentTarget));
    const supportedCurrency = currencyBases.includes(selected.base);
    const useCurrency = supportedCurrency ? currency : 'RUB';
    const rules = Object.fromEntries(
      flagKeys.map((key) => [key, values[key] === 'inherit' ? null : values[key] === 'true']),
    );
    const settings = {
      typeId: selected.id,
      overdueIncome: !!values.overdueIncome,
      overdueExpense: !!values.overdueExpense,
      forbidNegative: !!values.forbidNegative,
      balance: kopecks(String(values.balance), true),
      limit: selected.base === 'CREDIT' ? kopecks(String(values.limit ?? '0')) : '0',
      currency: useCurrency,
      ...(useCurrency !== 'RUB' && values.rate ? { micros: rateInput(String(values.rate)) } : {}),
    };
    const input = { ...values, ...settings, ...rules, ...appearance.fields, bankId: values.bankId || null };
    setBusy(true);
    setError('');
    try {
      const created = await portfolioClient.createAccount(item.id, input);
      appearance.remember();
      router.setDirty(false);
      await onCreated(created.id);
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="sheet modal-screen" aria-labelledby="new-account-title">
      <h1 id="new-account-title">{accountsRu.newAccountTitle}</h1>
      <p>{item.name}</p>
      <form
        className="modal-form"
        onChange={(event) => {
          if (isAppearancePickerTarget(event.target)) return;
          setDirty(true);
          setError('');
        }}
        onSubmit={(event) => void save(event)}
      >
        <fieldset>
          <legend>{accountsRu.accountBasic}</legend>
          <label>
            {accountsRu.accountName}
            <input ref={name} name="name" required maxLength={80} />
          </label>
          <BankSelect banks={item.banks} />
          <label>
            {accountsRu.accountType}
            <select name="typeId" value={typeId} onChange={(event) => chooseType(event.target.value)}>
              <option value="">{accountsRu.chooseType}</option>
              {item.types.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name ? type.icon + ' ' + type.name : accountsRu.bases[type.base]}
                </option>
              ))}
            </select>
          </label>
          {needsChoice && <p role="status">{accountsRu.noMatchingType}</p>}
          <IconPicker value={appearance} label={accountsRu.accountIcon} />
          {selected && (
            <>
              {currencyBases.includes(selected.base) && (
                <>
                  <label>
                    {currencyRu.currency}
                    <select
                      name="currency"
                      value={currency}
                      onChange={(event) => {
                        setCurrency(event.target.value);
                        setDirty(true);
                      }}
                    >
                      {['RUB', 'USD', 'EUR', 'CNY'].map((code) => (
                        <option key={code}>{code}</option>
                      ))}
                    </select>
                  </label>
                  {currency !== 'RUB' && (
                    <>
                      <label>
                        {currencyRu.rate}
                        <input
                          required={!item.accounts.some((account) => account.currency === currency)}
                          name="rate"
                          inputMode="decimal"
                        />
                        {item.accounts.some((account) => account.currency === currency) && (
                          <small>{currencyRu.shared}</small>
                        )}
                      </label>
                      <small>{currencyRu.limits}</small>
                    </>
                  )}
                </>
              )}
              <label>
                {ru.balance}
                <MoneyInput name="balance" required defaultValue="0" />
              </label>
              {['CREDIT', 'LOAN'].includes(selected.base) && <small>{accountsRu.debtHint}</small>}
              {selected.base === 'RECEIVABLE' && <small>{accountsRu.loanHint}</small>}
              {selected.base === 'CREDIT' && (
                <label>
                  {accountsRu.limit}
                  <MoneyInput name="limit" defaultValue="0" required />
                </label>
              )}
              <label>
                {accountsRu.opening}
                <DatePicker required name="opening" defaultValue={date} ariaLabel={accountsRu.opening} />
              </label>
            </>
          )}
        </fieldset>
        {selected && (
          <>
            <fieldset>
              <legend>{accountsRu.rules}</legend>
              {selected.base !== 'RECEIVABLE' && <RuleFields type={selected} inherit />}
              {selected.base === 'RECEIVABLE' && <RuleFields type={selected} inherit />}
              {selected.base === 'CREDIT' && <CreditModeChoices />}
            </fieldset>
            <fieldset>
              <legend>{accountsRu.accountForecast}</legend>
              <ForecastFields />
            </fieldset>
          </>
        )}
        {blocked && <p role="status">{ru.offlineUnavailable}</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button disabled={busy || blocked || !selected} title={blocked ? ru.offlineUnavailable : undefined}>
            {accountsRu.createAccount}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => router.navigate(`/accounts/${item.id}`)}
          >
            {ru.cancel}
          </button>
        </div>
      </form>
    </section>
  );
}
