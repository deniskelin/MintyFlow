import { useState } from 'react';
import type { Account, AccountType } from './contracts';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';

const help = {
  free: 'Влияет на сумму, которую можно потратить сейчас.',
  savings: 'Включает остаток в общую сумму накоплений.',
  net: 'Учитывает средства или долг при расчёте чистого капитала.',
};
export function RuleFields({
  type,
  account,
  inherit = true,
}: {
  type: AccountType;
  account?: Account;
  inherit?: boolean;
}) {
  return (
    <div className="account-rules">
      {(Object.keys(help) as (keyof typeof help)[]).map((key) => (
        <Rule
          key={key}
          field={key}
          base={type.base}
          initial={String(inherit ? (account?.rule?.[key] ?? 'inherit') : type.flags[key])}
          standard={type.flags[key]}
          inherit={inherit}
        />
      ))}
    </div>
  );
}
function Rule({
  field,
  base,
  initial,
  standard,
  inherit,
}: {
  field: keyof typeof help;
  base: string;
  initial: string;
  standard: boolean;
  inherit: boolean;
}) {
  const [value, set] = useState(initial);
  const enabled = value === 'inherit' ? standard : value === 'true';
  const locked = base === 'RECEIVABLE' && field === 'free';
  return (
    <div>
      <label>
        <strong>{ru.flags[field]}</strong>
        <small>{locked ? 'Выданный заём недоступен для расходов до возврата.' : help[field]}</small>
        <select aria-label={ru.flags[field]} name={field} value={value} onChange={(e) => set(e.target.value)}>
          {inherit && <option value="inherit">{accountsRu.inheritFromType}</option>}
          {!locked && <option value="true">{ru.enabled}</option>}
          <option value="false">{ru.flagOff}</option>
        </select>
      </label>
      {inherit && (
        <small role="status">
          {enabled ? 'Включено' : 'Выключено'} · {value === 'inherit' ? 'по типу счёта' : 'для этого счёта'}
        </small>
      )}
    </div>
  );
}
export function ForecastFields({ account }: { account?: Account }) {
  return (
    <>
      {(['overdueIncome', 'overdueExpense', 'forbidNegative'] as const).map((key) => (
        <label key={key} className="toggle">
          <input type="checkbox" name={key} defaultChecked={account?.[key] ?? key === 'overdueExpense'} />
          {accountsRu[key]}
        </label>
      ))}
    </>
  );
}

export function CreditModeChoices({ account }: { account?: Account }) {
  const mode = account?.rule?.creditMode ?? 'OWN';
  return (
    <fieldset className="account-modes">
      <legend>Что включать в свободные деньги</legend>
      {Object.entries(accountsRu.modes).map(([v, t]) => (
        <label key={v}>
          <input type="radio" name="creditMode" value={v} defaultChecked={mode === v} />
          {t}
        </label>
      ))}
    </fieldset>
  );
}
