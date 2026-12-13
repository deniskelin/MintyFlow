import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ru } from './ru';
import { Dialog, finance, kopecks, rubles } from './finance';
import { Sharing, Accept } from './sharing';
import { Accounts, Metrics, type AccountData, today } from './accounts';
import { Overview, Lifecycle, Bin } from './overview';
import { CreditCards, type CreditReport } from './credit';
import { CalendarNotice } from './series';
import { Journal, PortfolioNavigation, type Entry } from './journal';
import { useHome, type Jump } from './dashboard';
import type { Template } from './operation-tools';

type Category = { id: string; name: string; archived: boolean };
export type Portfolio = AccountData & {
  id: string;
  name: string;
  minimum: string;
  color: string;
  role: keyof typeof ru.roles;
  members?: { id: string; email: string; role: 'MANAGER' | 'VIEWER' }[];
  invites?: number;
  archived: boolean;
  categories: Category[];
  rows: Entry[];
  series: import('./series').Series[];
  calendar: { offer: boolean; loaded: boolean; changes: { name: string; before: string; after: string }[] };
  credits: CreditReport[];
  templates: Template[];
  cancelledTransfers: number;
};
export interface Data {
  onboarded: boolean;
  portfolios: Portfolio[];
  selection: string[];
  allSelected: boolean;
  summary: Portfolio['totals'];
  rows: Entry[];
  trash: { id: string; name: string; purgeAt: string }[];
}

type Editor = { type: 'portfolio'; item?: Portfolio } | { type: 'category'; parent: Portfolio; item?: Category };

function Edit({ editor, close, saved }: { editor: Editor; close: () => void; saved: (id?: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const title =
    editor.type === 'portfolio'
      ? editor.item
        ? ru.settings
        : ru.newPortfolio
      : editor.item
        ? ru.editCategory
        : ru.addCategory;
  async function save(form: HTMLFormElement, archive = false) {
    const fields = Object.fromEntries(new FormData(form));
    setBusy(true);
    try {
      if (editor.type === 'category') {
        const item = editor.item;
        await finance('/' + editor.parent.id + '/categories' + (item ? '/' + item.id : ''), {
          ...fields,
          archived: archive ? !item?.archived : item?.archived,
        });
        saved();
      } else {
        const result = await finance(editor.item ? '/' + editor.item.id + '/settings' : '', {
          ...fields,
          minimum: kopecks(String(fields.minimum)),
        });
        saved(result?.id);
      }
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void save(event.currentTarget);
        }}
      >
        <h2>{title}</h2>
        <label>
          {editor.type === 'portfolio' ? ru.portfolioName : ru.categoryName}
          <input
            autoFocus
            required
            maxLength={80}
            name="name"
            defaultValue={editor.item?.name}
            placeholder={editor.type === 'portfolio' ? ru.family : undefined}
          />
        </label>
        {editor.type === 'portfolio' && (
          <>
            <label>
              {ru.minimum}
              <input
                name="minimum"
                required
                inputMode="decimal"
                defaultValue={rubles(editor.item?.minimum ?? '0', false)}
              />
            </label>
            <small>{ru.minimumHint}</small>
            <label className="color">
              {ru.color}
              <input type="color" name="color" defaultValue={editor.item?.color ?? '#059669'} />
            </label>
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button disabled={busy}>{ru.save}</button>
        {editor.type === 'category' && editor.item && (
          <button
            type="button"
            className="plain"
            disabled={busy}
            onClick={(e) => save(e.currentTarget.form!, true)}
          >
            {editor.item.archived ? ru.restore : ru.archive}
          </button>
        )}
      </form>
    </Dialog>
  );
}

function Details({
  item,
  edit,
  reload,
  all,
  date,
  changeDate,
}: {
  item: Portfolio;
  edit: (editor: Editor) => void;
  reload: () => void;
  all: Portfolio[];
  date: string;
  changeDate: (date: string) => void;
}) {
  const canEdit = item.role !== 'VIEWER' && !item.archived;
  const [showArchive, setArchive] = useState(false);
  const archived = item.categories.filter((c) => c.archived);
  const row = (category: Category) =>
    canEdit ? (
      <button
        className="category plain"
        key={category.id}
        onClick={() => edit({ type: 'category', parent: item, item: category })}
      >
        {category.name}
        <span aria-hidden="true">›</span>
      </button>
    ) : (
      <div className="read-only" key={category.id}>
        {category.name}
      </div>
    );
  return (
    <section className="detail">
      <div className="summary">
        <div className="line">
          <h1>{item.name}</h1>
          <div className="line">
            {!item.archived && <Sharing item={item} reload={reload} />}
            {canEdit && (
              <button className="secondary" onClick={() => edit({ type: 'portfolio', item })}>
                {ru.settings}
              </button>
            )}
          </div>
        </div>
        <Metrics totals={item.totals} />
        {item.archived && <span className="badge">{ru.archivedPortfolio}</span>}
        <div className="line">
          <span>
            {ru.minimum} · {rubles(item.minimum)}
          </span>
          <label className="as-of">
            {ru.onDate}
            <input
              type="date"
              value={date}
              onChange={(event) => {
                if (event.target.value) changeDate(event.target.value);
              }}
            />
          </label>
        </div>
      </div>
      <CreditCards item={item} reload={reload} date={date} />
      <Accounts item={item} date={date} all={all} reload={reload} />
      {item.cancelledTransfers > 0 && (
        <p role="status">
          {ru.cancelledTransfers} · {item.cancelledTransfers}
        </p>
      )}
      <div className="sheet">
        <div className="line">
          <h2>{ru.categories}</h2>
          {canEdit && (
            <button className="secondary" onClick={() => edit({ type: 'category', parent: item })}>
              {ru.addCategory}
            </button>
          )}
        </div>
        <div className="category-list">{item.categories.filter((c) => !c.archived).map(row)}</div>
        {archived.length > 0 && (
          <>
            <button className="plain" aria-expanded={showArchive} onClick={() => setArchive(!showArchive)}>
              {ru.archiveCategories} ({archived.length})
            </button>
            {showArchive && <div className="category-list">{archived.map(row)}</div>}
          </>
        )}
      </div>
      {item.role === 'OWNER' && <Lifecycle item={item} reload={reload} />}
    </section>
  );
}

export function Workspace({ invite, viewerId }: { invite: string; viewerId: string }) {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const home = useHome(viewerId);
  const [jump, setJump] = useState<Jump>();
  const [current, select] = useState<string>(
    home.settings.start === 'accounts' || home.settings.start === 'analytics' ? home.settings.start : 'overview',
  );
  const [journal, setJournal] = useState<'operations' | 'forecast' | undefined>(
    home.settings.start === 'operations' || home.settings.start === 'forecast' ? home.settings.start : undefined,
  );
  const [date, changeDate] = useState(today);
  const [loadedDate, setLoadedDate] = useState(date);
  const [editor, edit] = useState<Editor>();
  const revision = useRef(0);
  async function reload(id?: string) {
    const next = ++revision.current;
    setError('');
    try {
      const result: Data = await finance('?date=' + date + '&today=' + today());
      if (next !== revision.current) return;
      setData(result);
      setLoadedDate(date);
      edit((previous) => {
        const id = previous?.type === 'category' ? previous.parent.id : previous?.item?.id;
        return id && !result.portfolios.some((p) => p.id === id && p.role !== 'VIEWER' && !p.archived)
          ? undefined
          : previous;
      });
      if (id) select(id);
    } catch {
      if (next === revision.current) setError(ru.connectionError);
    }
  }
  useEffect(() => {
    void reload();
    const refresh = () => {
      if (!document.hidden) void reload();
    };
    const timer = setInterval(refresh, 10000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [date]);
  const add = (
    <button
      className="new-portfolio"
      title={ru.newPortfolio}
      aria-label={ru.newPortfolio}
      onClick={() => edit({ type: 'portfolio' })}
    >
      <span aria-hidden="true">＋</span>
      <span>{ru.newPortfolio}</span>
    </button>
  );
  const selected = data?.portfolios.find((p) => p.id === current) ?? data?.portfolios[0];
  if (error)
    return (
      <section className="sheet welcome">
        <p role="alert" className="error">
          {error}
        </p>
        <button onClick={() => reload()}>{ru.retry}</button>
      </section>
    );
  if (!data) return <p role="status">{ru.wait}</p>;
  const overview = current === 'analytics' || current === 'overview' || (!current && data.portfolios.length > 1);
  const bin = <Bin trash={data.trash} reload={reload} />;
  return (
    <>
      {!journal && selected && !overview && <CalendarNotice key={selected.id} item={selected} reload={reload} />}
      {selected && journal ? (
        <Journal
          viewerId={viewerId}
          initialPage={journal}
          jump={jump}
          data={data}
          date={loadedDate}
          initial={overview ? '' : selected.id}
          exit={(id) => {
            select(id);
            setJournal(undefined);
            setJump(undefined);
          }}
          reload={reload}
        />
      ) : selected ? (
        <div className="layout">
          <PortfolioNavigation
            data={data}
            single={overview ? undefined : selected}
            date={loadedDate}
            select={select}
            open={setJournal}
            reload={reload}
          />
          <aside className="sheet">
            <h2>{ru.portfolios}</h2>
            <button className="secondary journal-link" onClick={() => setJournal('operations')}>
              {ru.operations}
            </button>
            <button
              className="plain"
              aria-pressed={overview && current !== 'analytics'}
              onClick={() => select('overview')}
            >
              {ru.overview}
            </button>
            <div className="choices">
              {data.portfolios.map((item) => (
                <button
                  key={item.id}
                  className="plain"
                  aria-pressed={!overview && selected.id === item.id}
                  onClick={() => select(item.id)}
                >
                  <i style={{ background: item.color }} />
                  {item.name}
                  <small>{item.archived ? ru.archivedPortfolio : ru.roles[item.role]}</small>
                </button>
              ))}
            </div>
            {add}
            {bin}
          </aside>
          {overview ? (
            <Overview
              analytics={current === 'analytics'}
              home={home}
              go={(target) => {
                setJump(target);
                setJournal(target.entry ? 'operations' : 'forecast');
              }}
              data={data}
              date={loadedDate}
              changeDate={changeDate}
              reload={reload}
              select={select}
            />
          ) : (
            <Details
              key={selected.id + selected.role + selected.archived}
              item={selected}
              edit={edit}
              reload={() => reload()}
              date={loadedDate}
              changeDate={changeDate}
              all={data.portfolios}
            />
          )}
        </div>
      ) : (
        <section className="sheet welcome">
          <svg width="66" height="66" viewBox="0 0 64 64" aria-hidden="true">
            <rect width="64" height="64" rx="18" fill="var(--accent-soft)" />
            <g stroke="var(--accent)" strokeWidth="2.4" fill="none" strokeLinejoin="round">
              <path d="M16 27V21L41 15V24M48 30V24H16V47H48V40" />
              <rect x="36" y="30" width="14" height="10" rx="3" />
              <circle cx="41" cy="35" r="1" />
            </g>
          </svg>
          <h1>{data.onboarded ? ru.empty : ru.portfolioSetup}</h1>
          <p>{ru.portfolioHint}</p>
          {add}
          {bin}
          {!data.onboarded && (
            <button
              className="plain"
              onClick={() =>
                finance('/skip', {})
                  .then(() => reload())
                  .catch(() => setError(ru.connectionError))
              }
            >
              {ru.skip}
            </button>
          )}
        </section>
      )}
      {invite && <Accept token={invite} joined={reload} />}
      {editor && (
        <Edit
          editor={editor}
          close={() => edit(undefined)}
          saved={(id) => {
            edit(undefined);
            void reload(id);
          }}
        />
      )}
    </>
  );
}
