import { AccountGroup } from './account-group';
import type { Account } from './account-shared';
import { accountsRu as ru } from './accounts-ru';
import { rubles } from './finance';

export const sections = {
  limit: 'Кредитный лимит',
  grace: 'Льготный период',
  minimum: 'Обязательный платёж и округление',
  interest: 'Проценты',
  fees: ru.drawLimits,
  allowance: ru.interestLimit,
  planning: 'Погашение задолженности',
  recurring: ru.recurringDrawTitle,
  alerts: 'Уведомления и сроки',
};
export type Section = keyof typeof sections;
const percent = (value: number) => (value / 100).toLocaleString('ru-RU') + '%';
export function CardMenu({ card, select }: { card: Account; select?: (key: Section) => void }) {
  const t = card.credit;
  const values: Record<Section, string> | null = t && {
    limit: rubles(card.limit),
    grace:
      t.mode === 'CALENDAR'
        ? `Выписка ${t.closingDay}-го, платёж ${t.paymentDay}-го`
        : t.mode === 'MANUAL'
          ? 'По выписке банка'
          : (t.mode === 'CYCLE' ? `Цикл ${t.cycle} дн. + ` : ru.creditModes[t.mode] + ' · ') + t.grace + ' дн.',
    minimum: percent(t.rate) + ' от долга · от ' + rubles(t.minimum),
    interest: percent(t.annual) + ' годовых',
    fees: rubles(t.cap) + ' без комиссии · ' + ru.drawPeriods[t.period].toLowerCase(),
    allowance:
      t.interestLimit === 'LINKED'
        ? ru.interestLimits.LINKED
        : t.interestLimit
          ? rubles(t.interestLimit.cap) + ' · ' + ru.drawPeriods[t.interestLimit.period]
          : ru.interestLimits.NONE,
    planning:
      ru.creditPlans[t.planning] +
      ' · ' +
      ru.creditStrategies[t.strategy] +
      (t.planning === 'AUTO' ? ' · за ' + t.leadDays + ' дн.' : ''),
    recurring: t.recurringDraw ? t.recurringDraw.day + '-го числа' : 'Выключено',
    alerts: t.alerts.length ? 'Выбрано событий · ' + t.alerts.length : 'Выключены',
  };
  const hints = {
    limit: rubles(card.limit) + ' · сумма, которую разрешил банк',
    grace: 'Когда заканчивается льгота и для каких операций она действует',
    minimum: 'Как банк рассчитывает минимальную сумму',
    interest: 'Годовая ставка и корректировка начислений',
    fees: 'Сколько можно снять бесплатно и как считается комиссия',
    allowance: 'Когда на снятие и переводы распространяется льгота',
    planning: 'Когда, сколько и с какого счёта планировать',
    recurring: 'Перевод после погашения долга',
    alerts: 'О каких событиях напоминать',
  };

  const plans: Section[] = ['planning', 'recurring', 'alerts'];
  const keys = Object.keys(sections) as Section[];
  const row = (key: Section) => {
    const info = (
      <span>
        {sections[key]}
        <small>{values?.[key] ?? hints[key]}</small>
      </span>
    );
    return select ? (
      <button type="button" className="plain" key={key} data-panel={key} onClick={() => select(key)}>
        {info}
        <span aria-hidden="true">›</span>
      </button>
    ) : (
      <div key={key}>
        {key === 'planning' && <h3>Планирование</h3>}
        {info}
      </div>
    );
  };
  if (!select) return <div className="card-menu">{keys.map(row)}</div>;
  return (
    <>
      <AccountGroup title="Условия кредитной карты">
        {!t && <small>Условия не настроены · Срок не указан</small>}
        {keys.filter((k) => !plans.includes(k)).map(row)}
      </AccountGroup>
      <AccountGroup title="Планирование">{plans.map(row)}</AccountGroup>
    </>
  );
}
