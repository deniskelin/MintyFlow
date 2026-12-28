import { ru } from './ru';
import { operationsRu } from './operations-ru';
import type { Portfolio } from './workspace';
import { kopecks, rubles } from './finance';
import { workbook } from './workbook';

export const fields = Object.keys(operationsRu.fileColumns) as (keyof typeof operationsRu.fileColumns)[];
export type Mapping = Partial<Record<(typeof fields)[number], number | undefined>>;
export type Separator = keyof typeof operationsRu.fileSeparators;
const separators = { semi: ';', comma: ',', tab: '\t' };
export function csv(bytes: ArrayBuffer, separator: Separator) {
  let s: string;
  try {
    s = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    s = new TextDecoder('windows-1251').decode(bytes);
  }
  const head = (s.split(/\r?\n/, 1)[0] ?? '').replace(/"(?:[^"]|"")*"/g, '');
  const sep =
    separator === 'auto'
      ? Object.values(separators).sort((a, b) => head.split(b).length - head.split(a).length)[0]!
      : separators[separator];
  const lines: string[][] = [];
  let row: string[] = [],
    value = '',
    quoted = false,
    closed = false;
  for (let i = 0; i <= s.length; i++) {
    const c = s[i] ?? '\n';
    if (quoted) {
      if (c !== '"') value += c;
      else if (s[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === sep || c === '\r' || c === '\n') {
      row.push(value);
      value = '';
      closed = false;
      if (row.length > 256) throw Error();
      if (c !== sep) {
        if (row.some((v) => v.trim())) lines.push(row);
        row = [];
        if (lines.length > 301) throw Error(ru.fileSize);
      }
    } else if (!value && !closed && c === '"') quoted = true;
    else if (closed) throw Error();
    else value += c;
  }
  if (quoted) throw Error();
  return lines;
}
const normalize = (s: string) => s.trim().normalize().toLowerCase().replaceAll('ё', 'е');
export function guess(header: string[]) {
  const result: Mapping = {};
  fields.forEach((key) => {
    const i = header.findIndex(
      (v) =>
        normalize(v) === normalize(operationsRu.fileColumns[key]) ||
        normalize(v) === key ||
        (key === 'amount' && normalize(v) === normalize(operationsRu.fileAmount)),
    );
    if (i >= 0) result[key] = i;
  });
  return result;
}
function parseDate(value: string, format: string, old: boolean) {
  let iso: string;
  if (/^\d{1,7}(?:\.\d+)?$/.test(value)) {
    const n = Math.floor(Number(value));
    if (!old && n === 60) throw Error();
    iso = new Date(Date.UTC(old ? 1904 : 1899, old ? 0 : 11, old ? 1 : n < 60 ? 31 : 30) + n * 86400000)
      .toISOString()
      .slice(0, 10);
  } else {
    const m = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/.exec(value);
    if (!m) throw Error();
    const [, a = '', b = '', c = ''] = m;
    const type = format === 'auto' ? (a.length === 4 ? 'YMD' : 'DMY') : format;
    const [y, month, d] = type === 'YMD' ? [a, b, c] : type === 'DMY' ? [c, b, a] : [c, a, b];
    iso = y + '-' + month.padStart(2, '0') + '-' + d.padStart(2, '0');
  }
  if (!/^\d{4}-\d\d-\d\d$/.test(iso) || iso < '0001-01-01' || new Date(iso).toISOString().slice(0, 10) !== iso)
    throw Error();
  return iso;
}
function parseValue(raw: string, decimal: string) {
  let s = raw.replace(/[\s₽]/gu, '').replace('−', '-').replace(/^\+/, '');
  if (decimal !== 'auto') {
    const group = decimal === ',' ? '.' : ',';
    if (s.includes(group)) {
      const before = (s.split(decimal)[0] ?? '').replace(/^-/, '');
      const [first = '', ...rest] = before.split(group);
      if (
        !rest.length ||
        !/^\d{1,3}$/.test(first) ||
        rest.some((v) => !/^\d{3}$/.test(v)) ||
        s.split(decimal).slice(1).join('').includes(group)
      )
        throw Error();
      s = s.replaceAll(group, '');
    }
  }
  const n = BigInt(kopecks(s, true));
  if (n === 0n) throw Error();
  return n;
}
export function parseRow(
  cells: string[],
  map: Mapping,
  p: Portfolio,
  format: string,
  old: boolean,
  decimal: string,
  fallback: string,
  actual: boolean,
) {
  const get = (k: keyof Mapping) => (cells[map[k] ?? -1] ?? '').trim();
  const match = (s: string, items: { name: string; id: string }[]) => {
    if (!s) return null;
    const matches = items.filter((o) => normalize(o.name) === normalize(s));
    if (matches.length !== 1) throw Error();
    return matches[0]!.id;
  };
  let key: keyof Mapping = 'date';
  try {
    const date = parseDate(get(key), format, old);
    key = 'amount';
    const n = parseValue(get(key), decimal);
    key = 'kind';
    const type = normalize(get(key));
    const kind = !type
      ? n < 0n
        ? 'EXPENSE'
        : 'INCOME'
      : [normalize(ru.opTypes.EXPENSE), 'expense'].includes(type)
        ? 'EXPENSE'
        : [normalize(ru.opTypes.INCOME), 'income'].includes(type)
          ? 'INCOME'
          : null;
    if (!kind || (n < 0n && kind === 'INCOME')) throw Error();
    key = 'actual';
    const status = normalize(get(key));
    const done = !status
      ? actual
      : [normalize(ru.performed), normalize(operationsRu.fileActual), 'true'].includes(status)
        ? true
        : [normalize(ru.plannedStatus), 'false'].includes(status)
          ? false
          : null;
    if (done === null) throw Error();
    key = 'account';
    const accountId = match(get(key), p.accounts) ?? (fallback || null),
      a = p.accounts.find((o) => o.id === accountId);
    if (
      (done && !a) ||
      (accountId &&
        (!a ||
          a.fx ||
          a.archivedOn ||
          date < a.opening ||
          p.types.some((t) => t.id === a.typeId && ['BROKERAGE', 'RECEIVABLE', 'LOAN'].includes(t.base))))
    )
      throw Error();
    key = 'category';
    const categoryId = match(
      get(key),
      p.categories.filter((c) => !c.archived),
    );
    key = 'tags';
    const tags = get(key)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (tags.length > 50 || tags.some((s) => s.length > 48 || /[#\p{Cc}]/u.test(s))) throw Error();
    key = 'name';
    const name = get(key);
    if (name.length > 120 || name.includes('\0')) throw Error();
    key = 'comment';
    const comment = get(key);
    if (comment.length > 2000 || comment.includes('\0')) throw Error();
    return {
      row: {
        date,
        kind,
        amount: String(n < 0n ? -n : n),
        ...(name ? { name } : {}),
        accountId,
        categoryId,
        tags,
        comment,
        done,
      },
    };
  } catch {
    return {
      error: operationsRu.fileError + ' «' + operationsRu.fileColumns[key] + '» · ' + get(key).slice(0, 70),
    };
  }
}
import type { ExportRow } from './contracts';
type RecordRow = ExportRow;
function quote(value: string, index: number) {
  const safe = index !== 1 && /^[\s\p{Cc}]*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function saveFile(rows: RecordRow[], format: string, period: string) {
  const header = [
    ...fields.map((k) => (k === 'amount' ? operationsRu.fileAmount : operationsRu.fileColumns[k])),
    operationsRu.opPortfolio,
  ];
  const table = [
    header,
    ...rows.map((r) => [
      r.date,
      rubles(r.amount, false),
      (
        {
          ...ru.opTypes,
          ...ru.legs,
          REFUND: ru.refund,
          ADJUST_UP: ru.adjustment,
          ADJUST_DOWN: ru.adjustment,
        } as Record<string, string>
      )[r.kind] ?? r.kind,
      r.name || (r.transfer ? ru.transferTypes[r.transfer] : ''),
      r.account,
      r.category,
      r.actual ? ru.performed : ru.plannedStatus,
      r.tags.join(', '),
      r.comment,
      r.portfolio,
    ]),
  ];
  const blob =
    format === 'xlsx'
      ? workbook(table, ru.operations)
      : format === 'json'
        ? new Blob([JSON.stringify({ version: 1, currency: 'RUB', unit: 'kopeck', operations: rows }, null, 2)], {
            type: 'application/json',
          })
        : new Blob(['\ufeff', table.map((r) => r.map(quote).join(';')).join('\r\n')], {
            type: 'text/csv;charset=utf-8',
          });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'MintyFlow-' + period + '.' + format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
