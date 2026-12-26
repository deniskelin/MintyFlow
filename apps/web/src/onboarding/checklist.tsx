import type { Intro, Portfolio } from '@mintyflow/contracts';
import { useNavigation, type Destination } from '../navigation-context';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';

const t = settingsRu.intro;

export type ChecklistRow = {
  key: string;
  name: string;
  done: boolean;
  target: Destination;
};

export function checklistRows(item: Portfolio, state: Intro): ChecklistRow[] {
  if (item.archived || item.role === 'VIEWER') return [];
  const goals = state.goals;
  const accounts = item.accounts.filter((a) => !a.archivedOn);
  const rows: ChecklistRow[] = [
    { key: 'account', name: ru.addAccount, done: accounts.length > 0, target: 'newAccount' },
  ];
  if (!goals.length || goals.some((goal) => goal !== 'loans')) {
    rows.push({ key: 'regular', name: t.regular, done: item.series.length > 0, target: 'series' });
    if (!goals.length || goals.includes('expenses') || goals.includes('planning') || goals.includes('family'))
      rows.push({ key: 'budget', name: t.budget, done: item.envelopes.length > 0, target: 'envelopes' });
  }
  if (goals.includes('savings'))
    rows.push({ key: 'savings', name: t.goal, done: !!item.hasGoals, target: 'goals' });
  if (goals.includes('loans'))
    rows.push({
      key: 'loan',
      name: t.steps.loan,
      done: accounts.some((a) => ['LOAN', 'CREDIT'].includes(a.base)),
      target: 'newLoan',
    });
  if (goals.includes('analytics'))
    rows.push({ key: 'analytics', name: t.review, done: item.rows.length > 0, target: 'plan' });
  if (item.role === 'OWNER' && (state.family || goals.includes('family')))
    rows.push({
      key: 'family',
      name: t.invite,
      done: !!item.members?.length || !!item.invites,
      target: 'members',
    });
  return [...rows.filter((row) => !row.done), ...rows.filter((row) => row.done)];
}

export function FurtherSteps({
  item,
  state,
  hide,
  onTour,
}: {
  item: Portfolio;
  state: Intro;
  hide: () => void;
  onTour?: (() => void) | undefined;
}) {
  const nav = useNavigation();
  const rows = checklistRows(item, state);
  if (!rows.length) return null;
  const done = rows.filter((row) => row.done).length;
  const next = rows.find((row) => !row.done);
  return (
    <details className="sheet intro-card" open>
      <summary>
        {t.checklist} · {done} / {rows.length}
      </summary>
      {next && (
        <p className="intro-checklist-next">
          {t.nextStep}: <strong>{next.name}</strong>
        </p>
      )}
      {rows.map((row) => (
        <button
          key={row.key}
          className="plain"
          aria-current={row.key === next?.key ? 'step' : undefined}
          onClick={() => nav.open(row.target, item.id)}
        >
          {row.done ? '✓ ' : '○ '}
          {row.name}
        </button>
      ))}
      {!state.tour && onTour && (
        <button type="button" className="secondary" onClick={onTour}>
          {t.tour.launch}
        </button>
      )}
      <button className="secondary" onClick={hide}>
        {t.hide}
      </button>
    </details>
  );
}
