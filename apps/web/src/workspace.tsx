import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ru } from './ru';

type Category = { id: string; name: string; archived: boolean };
export type Portfolio = {
  id: string;
  name: string;
  minimum: string;
  color: string;
  role: 'OWNER';
  categories: Category[];
};
interface Data {
  onboarded: boolean;
  portfolios: Portfolio[];
}

export function Dialog({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <button type="button" className="plain dismiss" aria-label={ru.close} onClick={close}>
        ×
      </button>
      {children}
    </dialog>
  );
}

export async function finance(path = '', data?: object) {
  const response = await fetch('/api/portfolios' + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 409) throw new Error(ru.duplicate);
  if (response.status === 400) throw new Error(ru.badData);
  if ([401, 403, 404].includes(response.status)) throw new Error(ru.denied);
  if (!response.ok) throw new Error(ru.connectionError);
  return response.status === 204 ? undefined : response.json();
}

export function rubles(value: string, group = true) {
  const digits = value.padStart(3, '0');
  const fraction = digits.slice(-2);
  const whole = digits.slice(0, -2);
  return (
    (group ? BigInt(whole).toLocaleString('ru-RU') : whole) +
    (fraction === '00' ? '' : ',' + fraction) +
    (group ? ' ₽' : '')
  );
}
export function kopecks(text: string) {
  const parsed = /^(\d{1,16})(?:[,.](\d{1,2}))?$/.exec(text.trim().replace(/[ \u00a0\u202f]/g, ''));
  if (!parsed) throw new Error(ru.invalidMoney);
  return BigInt(parsed[1] + (parsed[2] ?? '').padEnd(2, '0')).toString();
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

function Details({ item, edit }: { item: Portfolio; edit: (editor: Editor) => void }) {
  const [showArchive, setArchive] = useState(false);
  const archived = item.categories.filter((c) => c.archived);
  const row = (category: Category) => (
    <button
      className="category plain"
      key={category.id}
      onClick={() => edit({ type: 'category', parent: item, item: category })}
    >
      {category.name}
      <span aria-hidden="true">›</span>
    </button>
  );
  return (
    <section className="detail">
      <div className="summary">
        <div className="line">
          <h1>{item.name}</h1>
          <button className="secondary" onClick={() => edit({ type: 'portfolio', item })}>
            {ru.settings}
          </button>
        </div>
        <div>{ru.minimum}</div>
        <strong>{rubles(item.minimum)}</strong>
      </div>
      <div className="sheet">
        <div className="line">
          <h2>{ru.categories}</h2>
          <button className="secondary" onClick={() => edit({ type: 'category', parent: item })}>
            {ru.addCategory}
          </button>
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
    </section>
  );
}

export function Workspace() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [current, select] = useState('');
  const [editor, edit] = useState<Editor>();
  const revision = useRef(0);
  async function reload(id?: string) {
    const next = ++revision.current;
    setError('');
    try {
      const result: Data = await finance();
      if (next !== revision.current) return;
      setData(result);
      if (id) select(id);
    } catch {
      if (next === revision.current) setError(ru.connectionError);
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  const add = <button onClick={() => edit({ type: 'portfolio' })}>{ru.newPortfolio}</button>;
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
  return (
    <>
      {selected ? (
        <div className="layout">
          <aside className="sheet">
            <h2>{ru.portfolios}</h2>
            <div className="choices">
              {data.portfolios.map((item) => (
                <button
                  key={item.id}
                  className="plain"
                  aria-pressed={selected.id === item.id}
                  onClick={() => select(item.id)}
                >
                  <i style={{ background: item.color }} />
                  {item.name}
                  <small>{ru.owner}</small>
                </button>
              ))}
            </div>
            {add}
          </aside>
          <Details key={selected.id} item={selected} edit={edit} />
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
