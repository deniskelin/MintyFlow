import { offlineRuntimeSnapshot } from './offline';
import { Activity, useState, type FormEvent } from 'react';
import { Dialog, kopecks, rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import { DatePicker } from './date-picker';
import { MoneyInput } from './money-input';
import type { Account, AccountType } from './contracts';
import type { Portfolio } from './workspace';
import { RuleFields, ForecastFields } from './account-rules';
import { ProductFields, productLabels, productSummary, readProduct } from './account-product';
import { CardMenu, sections, type Section } from './card-menu';
import { Settings } from './credit';
import { Bank } from './bank';
import { ManualLoans } from './manual-loans';
import { ArchiveAccount, Reconcile } from './reconcile';
import { accountsRu as text } from './accounts-ru';
import { ru } from './ru';
import './account-settings.css';

type Props = {
  account: Account;
  item: Portfolio;
  selected: AccountType;
  date: string;
  reload: () => void;
  close: () => void;
  initial?: Section | undefined;
};
type Panel = Section | 'rules' | 'forecast' | 'product' | 'archive' | 'balance' | 'loan' | 'statement';
export function AccountSettings({ account, item, selected, date: today, reload, close, initial }: Props) {
  const date = today < account.opening ? account.opening : today;
  const [section, select] = useState<Panel | undefined>(initial);
  const [menu, showMenu] = useState(!initial);
  const [dirty, mark] = useState(false);
  const [name, rename] = useState(account.name);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [limit, preview] = useState<string>();
  const base = selected.base;
  const report = item.credits.find((r) => r.id === account.id);
  const loan = base === 'LOAN' || base === 'RECEIVABLE';
  const changed = name !== account.name;
  const confirmLoss = () => window.confirm('Отменить несохранённые изменения?');
  function exit() {
    if (!busy && (!(dirty || changed) || confirmLoss())) close();
  }
  function back() {
    if (!busy) {
      showMenu(true);
      fail('');
      preview(undefined);
    }
  }
  function go(next: Panel) {
    if (busy) return;
    if ((dirty && next !== section) || changed) {
      if (!confirmLoss()) return;
      rename(account.name);
      mark(false);
    }
    select(next);
    showMenu(false);
    fail('');
  }
  function cancel() {
    if (!busy && (!dirty || confirmLoss())) {
      mark(false);
      back();
    }
  }
  const touch = () => mark(true);
  const navigation = { close, back, exit, cancel, touch };
  const common = { account, item, date: today, reload, ...navigation };
  if (account.archivedOn) return <ArchiveAccount {...common} />;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = Object.fromEntries(f) as Record<string, string>;
    const choice = (k: string) => (v[k] === 'inherit' ? null : v[k] === 'true');
    fail('');
    try {
      let patch: object;
      if (menu && (dirty || !changed || busy)) return;
      if (menu) patch = { renameOnly: true };
      else if (section === 'limit') {
        const value = kopecks(v.accountLimit ?? '');
        if (!limit) {
          preview(value);
          return;
        }
        patch = { edit: { section, value: limit, revision: account.creditRevision } };
      } else if (section === 'rules')
        patch = {
          edit: { section },
          free: choice('free'),
          savings: choice('savings'),
          net: choice('net'),
          creditMode: v.creditMode ?? 'OWN',
        };
      else if (section === 'forecast')
        patch = {
          edit: {
            section,
            overdueIncome: f.has('overdueIncome'),
            overdueExpense: f.has('overdueExpense'),
            forbidNegative: f.has('forbidNegative'),
          },
        };
      else patch = { edit: { section: 'product', value: readProduct(account, v) } };
      wait(true);
      await portfolioClient.saveAccount(item.id, account.id, { name, since: v.since ?? date, ...patch });
      await Promise.resolve(reload());
      close();
    } catch (err) {
      fail((err as Error).message);
      wait(false);
    }
  }
  const action = (key: Panel, title: string, hint: string) => (
    <button
      type="button"
      className="plain"
      data-panel={key}
      disabled={key === 'statement' && !!offlineRuntimeSnapshot()}
      title={key === 'statement' && offlineRuntimeSnapshot() ? ru.offlineUnavailable : undefined}
      onClick={() => go(key)}
    >
      <span>
        {title}
        <small>{hint}</small>
      </span>
      <span aria-hidden="true">›</span>
    </button>
  );
  const context = selected.name || text.bases[base];
  const title =
    section === 'rules'
      ? text.rules
      : section === 'forecast'
        ? 'Прогнозирование'
        : section === 'loan'
          ? base === 'LOAN'
            ? 'Условия кредита'
            : 'Возврат займа'
          : section === 'limit'
            ? sections.limit
            : (productLabels[base] ?? 'Условия');
  const content = () => {
    if (!section) return null;
    if (section === 'balance') return <Reconcile {...common} date={date} />;
    if (section === 'archive') return <ArchiveAccount {...common} />;
    if (section === 'statement' && report)
      return <Bank card={account} item={item} report={report} reload={reload} navigation={navigation} />;
    if (section in sections && (section !== 'limit' || account.credit))
      return (
        <Settings card={account} {...{ date, item, report, reload, ...navigation }} section={section as Section} />
      );
    return (
      <Dialog size="md" title={title} description={account.name} close={exit} initialFocus=".account-back">
        <button className="plain account-back" type="button" onClick={back} disabled={busy}>
          ← Настройки счёта
        </button>
        {section === 'loan' ? (
          <ManualLoans loans={[account]} {...{ item, date, reload }} />
        ) : (
          <form className="account-panel" onSubmit={save}>
            {section === 'rules' && (
              <>
                <RuleFields type={selected} account={account} />
                {base === 'CREDIT' && (
                  <label>
                    Что включать в свободные деньги
                    <select name="creditMode" defaultValue={account.rule?.creditMode ?? 'OWN'}>
                      {Object.entries(text.modes).map(([v, t]) => (
                        <option key={v} value={v}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  С какой даты действуют правила
                  <DatePicker
                    name="since"
                    min={account.opening}
                    defaultValue={date}
                    required
                    ariaLabel="С какой даты действуют правила"
                    onChange={() => mark(true)}
                  />
                </label>
                <small>
                  Показатели пересчитаются с этой даты до следующей смены правил. Более ранние даты не изменятся.
                </small>
              </>
            )}
            {section === 'forecast' && (
              <>
                <p>
                  Выберите, какие просроченные операции учитывать в прогнозе. Эти настройки действуют для всего
                  счёта.
                </p>
                <ForecastFields account={account} />
              </>
            )}
            {section === 'product' && <ProductFields account={account} date={date} changed={() => mark(true)} />}
            {section === 'limit' && (
              <>
                <label hidden={!!limit}>
                  Кредитный лимит, ₽
                  <MoneyInput name="accountLimit" required defaultValue={rubles(account.limit, false)} />
                </label>
                {limit && (
                  <p role="status">
                    {rubles(account.limit)} → {rubles(limit)}
                  </p>
                )}
                <p>Срок не указан. Изменится только лимит. Платежи и условия карты не создаются.</p>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="account-buttons">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  if (limit) preview(undefined);
                  else cancel();
                }}
              >
                {limit ? 'Изменить' : 'Отмена'}
              </button>
              <button disabled={busy}>
                {section === 'limit' ? (limit ? 'Применить' : 'Проверить изменения') : ru.save}
              </button>
            </div>
          </form>
        )}
      </Dialog>
    );
  };
  return (
    <>
      {menu && (
        <Dialog
          size="md"
          title={text.editAccount}
          close={exit}
          initialFocus={section ? '[data-panel="' + section + '"]' : '.account-menu button'}
        >
          <div className="account-menu">
            <div className="account-heading">
              <h3>{name || account.name}</h3>
              <strong>{rubles(account.balance)}</strong>
            </div>
            <small>{context} · Тип задан при создании</small>
            <form onSubmit={save}>
              <label>
                Название счёта
                <input
                  name="name"
                  readOnly={dirty}
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
              {changed && (
                <div className="account-buttons">
                  <button className="secondary" type="button" onClick={() => rename(account.name)}>
                    Отмена
                  </button>
                  <button disabled={busy || !name.trim() || dirty}>Сохранить</button>
                </div>
              )}
            </form>
            {error && <p role="alert">{error}</p>}
            {dirty && section && (
              <div className="account-buttons">
                <button type="button" className="secondary" onClick={cancel}>
                  Отменить изменения
                </button>
                <button type="button" onClick={() => showMenu(false)}>
                  Продолжить редактирование
                </button>
              </div>
            )}
            <h3>Учёт</h3>
            {action(
              'rules',
              text.rules,
              (Object.keys(ru.flags) as (keyof typeof ru.flags)[])
                .filter((k) => account.flags[k])
                .map((k) => ru.flags[k])
                .join(' · ') || text.excluded,
            )}
            {action(
              'forecast',
              'Прогнозирование',
              [
                account.overdueIncome ? 'Просроченные доходы' : '',
                account.overdueExpense ? 'Просроченные расходы' : '',
                account.forbidNegative ? 'Запрет минуса' : '',
              ]
                .filter(Boolean)
                .join(' · ') || 'Просроченные операции исключены',
            )}
            {base === 'CREDIT' && (
              <>
                <h3>Условия кредитной карты</h3>
                {!account.credit && <small>Условия не настроены · Срок не указан</small>}
                <CardMenu card={account} select={go} />
              </>
            )}
            {productLabels[base] && (
              <>
                <h3>Условия счёта</h3>
                {action('product', productLabels[base], productSummary(account))}
              </>
            )}
            {loan &&
              action(
                'loan',
                base === 'LOAN' ? 'Условия кредита' : 'Возврат займа',
                base === 'LOAN' ? 'График, ставка и досрочное погашение' : 'Срок и получение возврата',
              )}
            <h3>Управление</h3>
            {report &&
              action('statement', 'Внести данные выписки', 'Обновить долг, доступный кредит и сроки погашения')}
            {action(
              'balance',
              'Исправить остаток на дату',
              'Сверить сумму и внести корректировку без дохода или расхода',
            )}
            {action('archive', text.archiveAccount, 'Сохранить историю и исключить счёт из активных')}
          </div>
        </Dialog>
      )}
      {section && (!menu || dirty) && (
        <Activity mode={menu ? 'hidden' : 'visible'}>
          <div key={section} onChangeCapture={section === 'loan' ? undefined : touch}>
            {content()}
          </div>
        </Activity>
      )}
    </>
  );
}
