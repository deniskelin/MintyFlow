import { useState, type ReactNode } from 'react';
import { Dialog, rubles } from './finance';
import { portfolioClient } from './portfolio-client';
import {
  confirmNegativeBalance,
  negativeFailure,
  negativeWritePayload,
  type NegativeConfirmation,
  type NegativeConfirmationChallenge,
} from './negative-confirmation';
import { ru } from './ru';
import { operationsRu } from './operations-ru';
import { readWorkbook } from './workbook';
import { csv, fields, guess, parseRow, saveFile, type Mapping, type Separator } from './exchange-format';
import type { Portfolio } from './workspace';
import './exchange.css';
import { PeriodPicker } from './date-picker';
import { singleMonth, type PeriodRange } from './period';
type Props = {
  portfolios: Portfolio[];
  scope: Portfolio[];
  month: string;
  reload: () => void;
  onOpenImport?: (() => void) | undefined;
};
type Row = NonNullable<ReturnType<typeof parseRow>['row']>;
type Review = { rows: Row[]; numbers: number[]; errors: string[]; token: string; duplicates: number[] };
const message = (e: unknown) => (e instanceof Error && e.message ? e.message : ru.connectionError);
function Picker({
  name,
  value,
  set,
  children,
}: {
  name: string;
  value: string;
  set: (v: string) => void;
  children: ReactNode;
}) {
  return (
    <label>
      {name}
      <select aria-label={name} value={value} onChange={(e) => set(e.target.value)}>
        {children}
      </select>
    </label>
  );
}
function ImportPanel({
  p,
  finish,
  busy,
  wait,
}: {
  p: Portfolio;
  finish: (count: number) => void;
  busy: boolean;
  wait: (v: boolean) => void;
}) {
  const [filename, labelFile] = useState('');
  const [book, setBook] = useState<Awaited<ReturnType<typeof readWorkbook>>>(),
    [raw, setRaw] = useState<ArrayBuffer>(),
    [sheet, change] = useState('0'),
    [separator, split] = useState<Separator>('auto');
  const [table, set] = useState<string[][]>([]),
    [map, bind] = useState<Mapping>({}),
    [format, dates] = useState('auto'),
    [decimal, units] = useState('auto'),
    [account, assign] = useState(''),
    [actual, status] = useState(false);
  const [review, check] = useState<Review>(),
    [selected, select] = useState<number[]>([]),
    [error, fail] = useState(''),
    [negativeChallenge, setNegativeChallenge] = useState<NegativeConfirmationChallenge>(),
    [negativeConfirmation, setNegativeConfirmation] = useState<NegativeConfirmation>();
  function populate(rows: string[][]) {
    if (rows.length > 301) throw Error(ru.fileSize);
    if (rows.length < 2 || rows[0]!.length < 2) throw Error();
    set(rows);
    bind(guess(rows[0]!));
  }
  async function load(action: () => Promise<string[][]>) {
    wait(true);
    set([]);
    fail('');
    check(undefined);
    try {
      populate(await action());
    } catch (e) {
      fail(message(e) === ru.fileSize ? ru.fileSize : operationsRu.fileBad);
    } finally {
      wait(false);
    }
  }
  async function file(f?: File) {
    labelFile(f?.name ?? '');
    status(false);
    assign('');
    dates('auto');
    units('auto');
    setBook(undefined);
    setRaw(undefined);
    change('0');
    split('auto');
    set([]);
    fail('');
    check(undefined);
    if (!f) return;
    await load(async () => {
      if (f.size > 5 * 1024 * 1024) throw Error();
      const bytes = await f.arrayBuffer();
      if (/\.xlsx$/i.test(f.name)) {
        const reader = await readWorkbook(bytes);
        setBook(reader);
        return reader.load(0);
      }
      if (!/\.csv$/i.test(f.name)) throw Error();
      setRaw(bytes);
      return csv(bytes, 'auto');
    });
  }
  async function preview() {
    const rows: Row[] = [],
      numbers: number[] = [],
      errors: string[] = [];
    table.slice(1).forEach((cells, i) => {
      const result = parseRow(cells, map, p, format, book?.old ?? false, decimal, account, actual);
      if (result.row) {
        rows.push(result.row);
        numbers.push(i + 2);
      } else errors.push(operationsRu.fileLine + ' ' + (i + 2) + ' · ' + result.error);
    });
    wait(true);
    fail('');
    setNegativeChallenge(undefined);
    setNegativeConfirmation(undefined);
    try {
      if (new TextEncoder().encode(JSON.stringify(rows)).length > 90000) throw Error(ru.fileSize);
      const { token, duplicates } = rows.length
        ? await portfolioClient.importPreview(p.id, { rows })
        : { token: '', duplicates: [] };
      check({ rows, numbers, errors, token, duplicates });
      select(rows.map((_, i) => i).filter((i) => !duplicates.includes(i)));
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  async function commit(r: Review) {
    wait(true);
    fail('');
    try {
      const result = await portfolioClient.importConfirm(
        p.id,
        negativeWritePayload(
          {
            rows: r.rows,
            selected,
            confirm: r.token,
          },
          negativeConfirmation,
        ),
      );
      finish(result.created);
    } catch (e) {
      const failure = negativeFailure(e);
      if (failure) {
        fail(failure.message);
        setNegativeChallenge(failure.challenge);
      } else {
        fail(message(e));
        setNegativeChallenge(undefined);
      }
    } finally {
      wait(false);
    }
  }
  if (review)
    return (
      <div>
        <h3>{operationsRu.fileReview}</h3>
        <small>
          {filename}
          {book ? ' · ' + book.sheets[+sheet]!.name : ''}
        </small>
        <p>
          {operationsRu.fileChoose} · {selected.length} • {operationsRu.fileDuplicates} · {review.duplicates.length}{' '}
          • {operationsRu.fileInvalid} · {review.errors.length}
        </p>
        <small>{operationsRu.fileHintReview}</small>
        <div className="exchange-list">
          {review.errors.map((e) => (
            <p className="error" key={e}>
              {e}
            </p>
          ))}
          {review.rows.map((r, i) => (
            <label className="toggle import-row" key={i}>
              <input
                type="checkbox"
                checked={selected.includes(i)}
                onChange={(e) => select(e.target.checked ? [...selected, i] : selected.filter((v) => v !== i))}
              />
              <span>
                {review.numbers[i]} · {r.date} · {r.name || ru.opTypes[r.kind as keyof typeof ru.opTypes]}
                <small>
                  {p.accounts.find((a) => a.id === r.accountId)?.name ?? ru.noAccount} ·{' '}
                  {p.categories.find((c) => c.id === r.categoryId)?.name ?? ru.noCategory} ·{' '}
                  {r.done ? ru.performed : ru.plannedStatus}
                </small>
                {review.duplicates.includes(i) && <b className="error">⚠ {operationsRu.fileDuplicate}</b>}
              </span>
              <strong>
                {r.kind === 'EXPENSE' ? '−' : '+'}
                {rubles(r.amount)}
              </strong>
            </label>
          ))}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {(negativeChallenge || negativeConfirmation) && (
          <label className="toggle">
            <input
              type="checkbox"
              checked={!!negativeConfirmation}
              onChange={(e) =>
                setNegativeConfirmation(
                  e.target.checked && negativeChallenge ? confirmNegativeBalance(negativeChallenge) : undefined,
                )
              }
            />
            {operationsRu.fileNegative}
          </label>
        )}
        <div className="file-actions">
          <button
            className="plain"
            onClick={() => {
              check(undefined);
              fail('');
            }}
          >
            {operationsRu.fileBack}
          </button>
          <button disabled={busy || !selected.length} onClick={() => commit(review)}>
            {operationsRu.fileAccept}
          </button>
        </div>
      </div>
    );
  return (
    <div hidden={!!review}>
      <label>
        {operationsRu.fileLabel}
        <input type="file" accept=".csv,.xlsx" onChange={(e) => file(e.target.files?.[0])} />
      </label>
      {filename && <small>{filename}</small>}
      <small>{operationsRu.fileHint}</small>
      {book && (
        <Picker
          name={operationsRu.fileSheet}
          value={sheet}
          set={(v) => {
            status(false);
            assign('');
            change(v);
            void load(() => book.load(+v));
          }}
        >
          {book.sheets.map((s, i) => (
            <option key={i} value={i}>
              {s.name}
            </option>
          ))}
        </Picker>
      )}
      {raw && (
        <Picker
          name={operationsRu.fileDelimiter}
          value={separator}
          set={(v) => {
            split(v as Separator);
            void load(() => Promise.resolve(csv(raw, v as Separator)));
          }}
        >
          {Object.entries(operationsRu.fileSeparators).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </Picker>
      )}
      {table.length > 0 && (
        <>
          <h3>{operationsRu.fileMapping}</h3>
          <div className="file-grid">
            {fields.map((k) => (
              <Picker
                key={k}
                name={operationsRu.fileColumns[k]}
                value={String(map[k] ?? '')}
                set={(v) => bind({ ...map, [k]: v === '' ? undefined : +v })}
              >
                <option value="">{k === 'kind' ? operationsRu.fileSigned : operationsRu.fileSkip}</option>
                {table[0]!.map((n, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {n.slice(0, 40)} · {table[1]?.[i]?.slice(0, 25)}
                  </option>
                ))}
              </Picker>
            ))}
          </div>
          <div className="file-grid">
            <Picker name={operationsRu.fileDates} value={format} set={dates}>
              <option value="auto">{operationsRu.fileAuto}</option>
              <option value="DMY">31.12.2026</option>
              <option value="MDY">12/31/2026</option>
              <option value="YMD">2026-12-31</option>
            </Picker>
            <Picker name={operationsRu.fileNumber} value={decimal} set={units}>
              <option value="auto">{operationsRu.fileAuto}</option>
              <option value=",">1 234,56</option>
              <option value=".">1 234.56</option>
            </Picker>
            <Picker name={operationsRu.fileFallback} value={account} set={assign}>
              <option value="">{ru.noAccount}</option>
              {p.accounts
                .filter((a) => !a.archivedOn)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </Picker>
            <Picker name={operationsRu.fileStatus} value={String(actual)} set={(v) => status(v === 'true')}>
              <option value="false">{ru.plannedStatus}</option>
              <option value="true">{ru.performed}</option>
            </Picker>
          </div>
          <small>{operationsRu.fileAccountHint}</small>
          <button
            disabled={busy || map.date === undefined || map.amount === undefined || map.amount === map.date}
            onClick={preview}
          >
            {operationsRu.filePreview}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

function Checks({
  label,
  items,
  values,
  set,
}: {
  label: string;
  items: { id: string; name: string }[];
  values: string[] | undefined;
  set: (v: string[] | undefined) => void;
}) {
  return (
    <details className="file-check">
      <summary>
        {label} · {values?.length ?? operationsRu.fileAll}
      </summary>
      <button className="plain" onClick={() => set(undefined)}>
        {operationsRu.fileAll}
      </button>
      {items.map((item) => (
        <label key={item.id} className="toggle">
          <input
            type="checkbox"
            checked={!values || values.includes(item.id)}
            onChange={(e) => {
              const current = values ?? items.map((v) => v.id);
              set(e.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id));
            }}
          />
          {item.name}
        </label>
      ))}
    </details>
  );
}
function ExportPanel({
  portfolios,
  scope,
  month,
  busy,
  wait,
}: Props & { busy: boolean; wait: (v: boolean) => void }) {
  const defaultPeriod = singleMonth(month + '-01');
  const [period, changePeriod] = useState<PeriodRange>(defaultPeriod);
  const from = period.from;
  const to = period.to;
  const [format, choose] = useState('xlsx');
  const [ids, pick] = useState<string[] | undefined>(scope.map((p) => p.id)),
    [accounts, select] = useState<string[]>(),
    [categories, filter] = useState<string[]>();
  const [error, fail] = useState(''),
    [count, show] = useState(0);
  const selected = portfolios.filter((p) => !ids || ids.includes(p.id));
  const allDates = selected.flatMap((p) => p.rows.map((row) => row.date)).sort();
  const allTime: PeriodRange | null = allDates.length
    ? { mode: 'dates', from: allDates[0]!, to: allDates[allDates.length - 1]! }
    : null;
  const options = (key: 'accounts' | 'categories') =>
    selected.flatMap((p) => p[key].map((i) => ({ id: i.id, name: p.name + ' · ' + i.name })));
  async function download() {
    wait(true);
    fail('');
    show(0);
    try {
      const rows = await portfolioClient.exportOperations({
        portfolios: selected.map((p) => p.id),
        accounts,
        categories,
        from,
        to,
      });
      if (!rows.length) throw Error(operationsRu.fileNone);
      saveFile(rows, format, from + '_' + to);
      show(rows.length);
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="file-grid">
        <div className="file-period">
          <PeriodPicker
            value={period}
            onApply={changePeriod}
            onReset={() => changePeriod(defaultPeriod)}
            canReset={
              period.mode !== defaultPeriod.mode ||
              period.from !== defaultPeriod.from ||
              period.to !== defaultPeriod.to
            }
            ariaLabel={ru.period}
            allowAllTime
            allTime={allTime}
          />
        </div>
      </div>
      <Picker name={operationsRu.fileFormats} value={format} set={choose}>
        {['xlsx', 'csv', 'json'].map((f) => (
          <option key={f} value={f}>
            {f.toUpperCase()}
          </option>
        ))}
      </Picker>
      <Checks
        label={operationsRu.portfolios}
        items={portfolios}
        values={ids}
        set={(v) => {
          pick(v);
          select(undefined);
          filter(undefined);
        }}
      />
      <Checks label={ru.accounts} items={options('accounts')} values={accounts} set={select} />
      <Checks label={ru.categories} items={options('categories')} values={categories} set={filter} />
      <small>{operationsRu.fileExportHint}</small>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {count > 0 && (
        <p role="status">
          {operationsRu.fileTotal} · {count}
        </p>
      )}
      <button
        disabled={
          busy ||
          !from ||
          !to ||
          from > to ||
          !selected.length ||
          accounts?.length === 0 ||
          categories?.length === 0
        }
        onClick={download}
      >
        {operationsRu.fileDownload}
      </button>
    </>
  );
}
export function Exchange(props: Props) {
  const [mode, open] = useState<'import' | 'export'>(),
    [id, pick] = useState(''),
    [busy, wait] = useState(false),
    [count, done] = useState(0);
  const writable = props.portfolios.filter((p) => !p.archived && p.role !== 'VIEWER');
  const p = writable.find((p) => p.id === id);
  return (
    <>
      {writable.length > 0 && (
        <button
          className="secondary"
          onClick={() => {
            props.onOpenImport?.();
            pick(writable.find((p) => props.scope.includes(p))?.id ?? writable[0]!.id);
            done(0);
            open('import');
          }}
        >
          {operationsRu.fileImport}
        </button>
      )}
      <button className="secondary" onClick={() => open('export')}>
        {operationsRu.fileExport}
      </button>
      {mode && (
        <Dialog
          close={() => {
            if (!busy) open(undefined);
          }}
        >
          <h2>{mode === 'import' ? operationsRu.fileImport : operationsRu.fileExport}</h2>
          <fieldset className="file-panel" disabled={busy}>
            {mode === 'export' ? (
              <ExportPanel {...props} busy={busy} wait={wait} />
            ) : count ? (
              <>
                <p role="status">
                  {operationsRu.fileDone} · {count}
                </p>
                <button onClick={() => open(undefined)}>{ru.close}</button>
              </>
            ) : (
              <>
                <Picker name={operationsRu.filePortfolio} value={id} set={pick}>
                  {writable.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </Picker>
                {p ? (
                  <ImportPanel
                    key={p.id}
                    p={p}
                    wait={wait}
                    busy={busy}
                    finish={(n) => {
                      done(n);
                      props.reload();
                    }}
                  />
                ) : (
                  <p>{operationsRu.fileNoAccess}</p>
                )}
              </>
            )}
          </fieldset>
        </Dialog>
      )}
    </>
  );
}
