import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { importProfileSettingsSchema, type ImportProfile } from './contracts';
import { Dialog, rubles } from './finance';
import { portfolioClient, PortfolioClientError } from './portfolio-client';
import type { ImportChoice, ImportMatchReason, ImportPreviewRow, ImportRule } from './contracts';
import { ImportRulesPanel } from './import-rules';
import { suggestImportRule, type ImportRuleSuggestion } from './import-rule-suggest';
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
import { accountLabel as accountTitle } from './account-shared';
import './exchange.css';
import { PeriodPicker } from './date-picker';
import { formatDmy, singleMonth, type PeriodRange } from './period';
type Props = {
  portfolios: Portfolio[];
  scope: Portfolio[];
  month: string;
  reload: () => void;
  onOpenImport?: (() => void) | undefined;
};
type Row = NonNullable<ReturnType<typeof parseRow>['row']>;
type ImportRowInput = Row & { manual?: { category?: boolean; tags?: boolean } };
type RowEdit = {
  categoryId?: string | null | undefined;
  categoryManual?: boolean | undefined;
  tags?: string[] | undefined;
  tagsManual?: boolean | undefined;
  tagsText?: string | undefined;
};
type Review = {
  rows: ImportRowInput[];
  numbers: number[];
  errors: string[];
  token: string;
  duplicates: number[];
  info: ImportPreviewRow[];
};
type Decision = { planId: string | null; completion: 'partial' | 'finish'; nextDate?: string | undefined };

function mergeRows(rows: readonly ImportRowInput[], edits: Record<number, RowEdit>): ImportRowInput[] {
  return rows.map((row, index) => {
    const edit = edits[index];
    if (!edit?.categoryManual && !edit?.tagsManual) return row;
    return {
      ...row,
      ...(edit.categoryManual ? { categoryId: edit.categoryId ?? null } : {}),
      ...(edit.tagsManual ? { tags: edit.tags ?? [] } : {}),
      manual: {
        ...(edit.categoryManual ? { category: true } : {}),
        ...(edit.tagsManual ? { tags: true } : {}),
      },
    };
  });
}
const message = (e: unknown) => (e instanceof Error && e.message ? e.message : ru.connectionError);
const reasonLabels: Record<ImportMatchReason, string> = {
  direction: operationsRu.fileReasonDirection,
  account: operationsRu.fileReasonAccount,
  'open-account': operationsRu.fileReasonOpenAccount,
  'same-date': operationsRu.fileReasonSameDate,
  'near-date': operationsRu.fileReasonNearDate,
  'amount-equal': operationsRu.fileReasonAmountEqual,
  'amount-less': operationsRu.fileReasonAmountLess,
  'amount-more': operationsRu.fileReasonAmountMore,
  name: operationsRu.fileReasonName,
  category: operationsRu.fileReasonCategory,
  comment: operationsRu.fileReasonComment,
  tags: operationsRu.fileReasonTags,
};
function planById(info: ImportPreviewRow, id: string | null | undefined) {
  return id ? info.plans.find((plan) => plan.id === id) : undefined;
}
function initialDecision(row: Row, info: ImportPreviewRow, duplicate: boolean): Decision {
  if (info.classification === 'plan-match' && !duplicate && info.suggestedPlanId) {
    const plan = planById(info, info.suggestedPlanId);
    if (plan) {
      return {
        planId: plan.id,
        completion: BigInt(row.amount) < BigInt(plan.outstanding) ? 'partial' : 'finish',
      };
    }
  }
  return { planId: null, completion: 'finish' };
}
function defaultDecision(row: Row, info: ImportPreviewRow, duplicates: readonly number[], index: number): Decision {
  return initialDecision(row, info, duplicates.includes(index));
}
function defaultSelected(rows: readonly Row[], info: readonly ImportPreviewRow[], duplicates: readonly number[]) {
  return rows
    .map((_, index) => index)
    .filter(
      (index) =>
        !duplicates.includes(index) && !(info[index]!.classification === 'plan-match' && info[index]!.ambiguous),
    );
}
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
  finish: (result: { created: number; confirmed: number }) => void;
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
    [decisions, setDecisions] = useState<Record<number, Decision>>({}),
    [edits, setEdits] = useState<Record<number, RowEdit>>({}),
    [rules, setRules] = useState<ImportRule[]>([]),
    [suggestionDismissed, setSuggestionDismissed] = useState(false),
    [ruleNotice, setRuleNotice] = useState(''),
    [conflict, setConflict] = useState<number[]>([]),
    [error, fail] = useState(''),
    [negativeChallenge, setNegativeChallenge] = useState<NegativeConfirmationChallenge>(),
    [negativeConfirmation, setNegativeConfirmation] = useState<NegativeConfirmation>();
  const [profiles, setProfiles] = useState<ImportProfile[]>();
  const [profileId, chooseProfile] = useState('');
  const [profileName, nameProfile] = useState('');
  const [hasHeaders, setHeaders] = useState(true);
  const [notice, notify] = useState('');
  const [warning, warn] = useState('');
  const invalidMapping =
    (hasHeaders && table.length < 2) ||
    map.date === undefined ||
    map.amount === undefined ||
    map.date === map.amount;
  const current = profiles?.find((item) => item.id === profileId);
  const groupId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewing = !!review;
  useEffect(() => {
    if (reviewing) reviewHeading.current?.focus();
  }, [reviewing]);
  useEffect(() => {
    let active = true;
    void portfolioClient
      .listImportProfiles(p.id)
      .then((items) => {
        if (active) setProfiles(items);
      })
      .catch(() => {
        if (active) {
          setProfiles([]);
          fail(operationsRu.profileUnavailable);
        }
      });
    void portfolioClient
      .listImportRules(p.id)
      .then((rows) => {
        if (active) setRules(rows);
      })
      .catch(() => {
        if (active) setRules([]);
      });
    return () => {
      active = false;
    };
  }, [p.id]);
  const accountLabel = (id: string | null | undefined) => {
    const account = id ? p.accounts.find((item) => item.id === id) : undefined;
    return account ? accountTitle(account) : ru.noAccount;
  };
  const categoryLabel = (id: string | null | undefined) =>
    id ? (p.categories.find((item) => item.id === id)?.name ?? ru.noCategory) : ru.noCategory;
  const tagsLabel = (tags: readonly string[]) => (tags.length ? tags.join(', ') : operationsRu.rulesNoTags);
  function resetProfile(rows: string[][]) {
    bind(guess(rows[0] ?? []));
    chooseProfile('');
    nameProfile('');
    notify('');
    warn('');
    dates('auto');
    units('auto');
    assign('');
    status(false);
    setHeaders(true);
  }
  function compatible(item: ImportProfile, rows: string[][], bytes?: ArrayBuffer) {
    const { width, headers, separator } = item.settings;
    const first = rows[0]!;
    if (first.length !== width || headers.some((value, i) => value !== first[i])) return false;
    if (bytes && separator !== 'auto') {
      try {
        return JSON.stringify(csv(bytes, separator)[0]) === JSON.stringify(first);
      } catch {
        return false;
      }
    }
    return true;
  }
  async function applySettings(
    item: ImportProfile,
    rows: string[][],
    automatic: boolean,
    old: boolean,
    bytes?: ArrayBuffer,
  ) {
    if (rows.length && !compatible(item, rows, bytes)) {
      warn(operationsRu.profileMismatch);
      return;
    }
    chooseProfile(item.id);
    nameProfile(item.name);
    notify('');
    warn('');
    if (!rows.length) return;
    const s = item.settings;
    const fallback = p.accounts.find((a) => a.id === item.accountId && !a.archivedOn)?.id ?? '';
    const offset = s.headers.length ? 1 : 0;
    bind(s.map);
    dates(s.format);
    units(s.decimal);
    status(s.actual);
    assign(fallback);
    setHeaders(!!offset);
    if (bytes) split(s.separator);
    const ambiguous = rows.slice(offset).some((row) => {
      const match = /^(\d{1,2})[./-](\d{1,2})[./-]\d{4}$/.exec(row[s.map.date]?.trim() ?? '');
      return match && Number(match[1]) <= 12 && Number(match[2]) <= 12 && Number(match[1]) !== Number(match[2]);
    });
    if (item.accountId && !fallback) warn(operationsRu.profileAccount);
    else if (ambiguous) warn(operationsRu.profileDate);
    else if (rows.some((row) => row.length !== s.width)) warn(operationsRu.profileMismatch);
    else if (automatic && rows.length > offset)
      await preview(rows, s.map, s.format, old, s.decimal, fallback, s.actual, offset);
  }
  async function manage(action: 'create' | 'rename' | 'remove') {
    wait(true);
    fail('');
    notify('');
    try {
      if (action === 'remove') {
        await portfolioClient.removeImportProfile(p.id, profileId);
        setProfiles((items) => items?.filter((item) => item.id !== profileId));
        chooseProfile('');
        nameProfile('');
        notify(operationsRu.profileRemoved);
        return;
      }
      const settings =
        action === 'create'
          ? importProfileSettingsSchema.safeParse({
              headers: hasHeaders ? table[0] : [],
              width: table[0]!.length,
              separator,
              format,
              decimal,
              actual,
              map,
            }).data
          : undefined;
      if (action === 'create' && !settings) throw Error(operationsRu.profileInvalid);
      const saved = await portfolioClient.saveImportProfile(
        p.id,
        action === 'create' ? undefined : profileId,
        settings ? { name: profileName, accountId: account || null, settings } : { name: profileName },
      );
      setProfiles((items) => [...(items ?? []).filter((item) => item.id !== saved.id), saved]);
      chooseProfile(saved.id);
      nameProfile(saved.name);
      notify(operationsRu.profileSaved);
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  async function load(
    action: () => Promise<string[][]>,
    detect = true,
    source?: { bytes?: ArrayBuffer; old?: boolean },
  ) {
    wait(true);
    set([]);
    fail('');
    check(undefined);
    resetProfile([]);
    try {
      const rows = await action();
      if (rows.length > 301) throw Error(ru.fileSize);
      if (!rows.length || rows[0]!.length < 2) throw Error();
      set(rows);
      resetProfile(rows);
      if (!detect || !profiles?.length) return;
      if (current && !table.length) {
        await applySettings(current, rows, false, source?.old ?? false, source?.bytes);
        return;
      }
      const matches = profiles.filter(
        (item) => item.settings.headers.length && compatible(item, rows, source?.bytes),
      );
      if (matches.length === 1) await applySettings(matches[0]!, rows, true, source?.old ?? false, source?.bytes);
      else warn(matches.length ? operationsRu.profileMultiple : operationsRu.profileMismatch);
    } catch (e) {
      fail(message(e) === ru.fileSize ? ru.fileSize : operationsRu.fileBad);
    } finally {
      wait(false);
    }
  }
  async function file(f?: File) {
    labelFile(f?.name ?? '');
    setBook(undefined);
    setRaw(undefined);
    change('0');
    split('auto');
    set([]);
    fail('');
    setConflict([]);
    setEdits({});
    setSuggestionDismissed(false);
    setRuleNotice('');
    check(undefined);
    if (!f) {
      resetProfile([]);
      return;
    }
    const source: { bytes?: ArrayBuffer; old?: boolean } = {};
    await load(
      async () => {
        if (f.size > 5 * 1024 * 1024) throw Error();
        const bytes = await f.arrayBuffer();
        if (/\.xlsx$/i.test(f.name)) {
          const reader = await readWorkbook(bytes);
          source.old = reader.old;
          setBook(reader);
          return reader.load(0);
        }
        if (!/\.csv$/i.test(f.name)) throw Error();
        source.bytes = bytes;
        setRaw(bytes);
        return csv(bytes, 'auto');
      },
      true,
      source,
    );
  }
  async function applyPreview(
    rows: Row[],
    numbers: number[],
    errors: string[],
    previous?: { review: Review; decisions: Record<number, Decision>; selected: number[] },
  ) {
    if (new TextEncoder().encode(JSON.stringify(rows)).length > 90000) throw Error(ru.fileSize);
    const response = rows.length
      ? await portfolioClient.importPreview(p.id, { rows })
      : { token: '', duplicates: [], rows: [] };
    const nextDecisions: Record<number, Decision> = {};
    rows.forEach((row, index) => {
      const info = response.rows[index]!;
      let decision = defaultDecision(row, info, response.duplicates, index);
      const prior = previous?.decisions[index];
      if (prior) {
        if (prior.planId === null) decision = { planId: null, completion: 'finish' };
        else {
          const plan = planById(info, prior.planId);
          if (plan) {
            const less = BigInt(row.amount) < BigInt(plan.outstanding);
            decision = {
              planId: plan.id,
              completion: less ? prior.completion : 'finish',
              ...(less && prior.completion === 'partial' && prior.nextDate ? { nextDate: prior.nextDate } : {}),
            };
          } else decision = { planId: null, completion: 'finish' };
        }
      }
      nextDecisions[index] = decision;
    });
    const nextSelected = previous
      ? rows
          .map((_, index) => index)
          .filter(
            (index) =>
              previous.selected.includes(index) ||
              (!response.duplicates.includes(index) &&
                !(response.rows[index]!.classification === 'plan-match' && response.rows[index]!.ambiguous) &&
                response.rows[index]!.classification !== 'already-recorded'),
          )
      : defaultSelected(rows, response.rows, response.duplicates);
    check({
      rows,
      numbers,
      errors,
      token: response.token,
      duplicates: response.duplicates,
      info: response.rows,
    });
    setDecisions(nextDecisions);
    select(nextSelected);
  }
  async function preview(
    data = table,
    mapping = map,
    dateFormat = format,
    old = book?.old ?? false,
    numberFormat = decimal,
    fallback = account,
    done = actual,
    offset = hasHeaders ? 1 : 0,
  ) {
    if (data.length - offset > 300) {
      fail(ru.fileSize);
      return;
    }
    const rows: Row[] = [],
      numbers: number[] = [],
      errors: string[] = [];
    data.slice(offset).forEach((cells, i) => {
      const result = parseRow(cells, mapping, p, dateFormat, old, numberFormat, fallback, done);
      if (result.row) {
        rows.push(result.row);
        numbers.push(i + 1 + offset);
      } else errors.push(operationsRu.fileLine + ' ' + (i + 1 + offset) + ' · ' + result.error);
    });
    wait(true);
    fail('');
    setConflict([]);
    setNegativeChallenge(undefined);
    setNegativeConfirmation(undefined);
    try {
      setEdits({});
      setSuggestionDismissed(false);
      setRuleNotice('');
      await applyPreview(rows, numbers, errors);
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  async function refreshPreview() {
    if (!review) return;
    wait(true);
    fail('');
    setConflict([]);
    try {
      const rows = mergeRows(review.rows, edits);
      await applyPreview(rows, review.numbers, review.errors, { review, decisions, selected });
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  function changeCategory(index: number, value: string) {
    setRuleNotice('');
    setEdits((current) => ({
      ...current,
      [index]: {
        ...current[index],
        categoryId: value || null,
        categoryManual: true,
      },
    }));
  }
  function changeTags(index: number, value: string) {
    setRuleNotice('');
    setEdits((current) => ({
      ...current,
      [index]: {
        ...current[index],
        tagsText: value,
        tags: value
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        tagsManual: true,
      },
    }));
  }
  async function saveSuggestion(suggestion: ImportRuleSuggestion) {
    wait(true);
    fail('');
    setRuleNotice('');
    try {
      const saved = await portfolioClient.saveImportRule(p.id, undefined, {
        kind: suggestion.kind,
        accountId: suggestion.accountId,
        description: suggestion.description,
        categoryId: suggestion.categoryId,
        tags: suggestion.tags,
      });
      setRules((current) =>
        [...current, saved].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)),
      );
      setSuggestionDismissed(true);
      setRuleNotice(operationsRu.rulesSaved);
      if (review) {
        const rows = mergeRows(review.rows, edits);
        await applyPreview(rows, review.numbers, review.errors, { review, decisions, selected });
      }
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  function choosePlan(index: number, planId: string | null) {
    if (!review) return;
    const row = review.rows[index]!,
      info = review.info[index]!;
    const chosen = planById(info, planId);
    setDecisions((current) => ({
      ...current,
      [index]: chosen
        ? {
            planId: chosen.id,
            completion: BigInt(row.amount) < BigInt(chosen.outstanding) ? 'partial' : 'finish',
          }
        : { planId: null, completion: 'finish' },
    }));
    if (chosen)
      select((current) => (current.includes(index) ? current : [...current, index].sort((a, b) => a - b)));
  }
  function chooseCompletion(index: number, completion: 'partial' | 'finish') {
    setDecisions((current) => {
      const decision = current[index] ?? { planId: null, completion: 'finish' };
      return {
        ...current,
        [index]: {
          ...decision,
          completion,
          ...(completion === 'finish' ? { nextDate: undefined } : {}),
        },
      };
    });
  }
  function setNextDate(index: number, value: string) {
    setDecisions((current) => {
      const decision = current[index] ?? { planId: null, completion: 'finish' };
      return { ...current, [index]: { ...decision, nextDate: value || undefined } };
    });
  }
  function toggle(index: number, checked: boolean) {
    select((current) =>
      checked
        ? current.includes(index)
          ? current
          : [...current, index].sort((a, b) => a - b)
        : current.filter((value) => value !== index),
    );
  }
  async function commit(r: Review) {
    wait(true);
    fail('');
    setConflict([]);
    const choices: ImportChoice[] = [];
    for (const index of selected) {
      const row = r.rows[index]!,
        info = r.info[index]!;
      const decision = decisions[index] ?? defaultDecision(row, info, r.duplicates, index);
      const plan = planById(info, decision.planId);
      if (!plan) {
        choices.push({ index, action: 'create' });
        continue;
      }
      const partial = BigInt(row.amount) < BigInt(plan.outstanding) && decision.completion === 'partial';
      choices.push({
        index,
        action: 'confirm',
        planId: plan.id,
        completion: partial ? 'partial' : 'finish',
        ...(partial && decision.nextDate ? { nextDate: decision.nextDate } : {}),
      });
    }
    try {
      const result = await portfolioClient.importConfirm(
        p.id,
        negativeWritePayload(
          {
            rows: mergeRows(r.rows, edits),
            selected,
            choices,
            confirm: r.token,
          },
          negativeConfirmation,
        ),
      );
      finish(result);
    } catch (e) {
      const failure = negativeFailure(e);
      if (failure) {
        fail(failure.message);
        setNegativeChallenge(failure.challenge);
      } else if (e instanceof PortfolioClientError && e.kind === 'file-stale') {
        setConflict(e.conflictRows?.length ? e.conflictRows : selected);
        fail(operationsRu.fileConflictReview);
        setNegativeChallenge(undefined);
      } else {
        fail(message(e));
        setNegativeChallenge(undefined);
      }
    } finally {
      wait(false);
    }
  }
  function renderRow(r: ImportRowInput, index: number) {
    if (!review) return null;
    const info = review.info[index]!;
    const edit = edits[index];
    const decision = decisions[index] ?? defaultDecision(r, info, review.duplicates, index);
    const plan = planById(info, decision.planId);
    const status =
      info.classification === 'already-recorded'
        ? operationsRu.fileStatusRecorded
        : info.classification === 'plan-match'
          ? operationsRu.fileStatusMatch
          : operationsRu.fileStatusNew;
    const amount = BigInt(r.amount);
    const less = !!plan && amount < BigInt(plan.outstanding);
    const more = !!plan && amount > BigInt(plan.outstanding);
    const remainder = plan ? BigInt(plan.outstanding) - amount : 0n;
    const accountName = accountLabel(r.accountId);
    const effectiveCategoryId = edit?.categoryManual ? (edit.categoryId ?? null) : info.result.categoryId;
    const effectiveTags = edit?.tagsManual ? (edit.tags ?? []) : info.result.tags;
    const categoryName = categoryLabel(effectiveCategoryId);
    const tagsText = edit?.tagsManual ? (edit.tagsText ?? effectiveTags.join(', ')) : effectiveTags.join(', ');
    const manuallyEdited = edit?.categoryManual === true || edit?.tagsManual === true;
    const planAccount = plan ? accountLabel(plan.accountId) : ru.noAccount;
    const planCategory = plan?.categoryId
      ? (p.categories.find((item) => item.id === plan.categoryId)?.name ?? ru.noCategory)
      : null;
    const dateDelta =
      plan && plan.dateDeltaDays !== 0
        ? ` · ${Math.abs(plan.dateDeltaDays)} ${operationsRu.fileDays} ${
            plan.dateDeltaDays > 0 ? operationsRu.fileDaysAfter : operationsRu.fileDaysBefore
          }`
        : '';
    const amountDelta = plan ? BigInt(plan.amountDelta) : 0n;
    const amountDeltaText =
      amountDelta !== 0n
        ? ` · ${
            amountDelta < 0n ? operationsRu.fileAmountLessDiff : operationsRu.fileAmountMoreDiff
          } ${rubles(String(amountDelta < 0n ? -amountDelta : amountDelta))}`
        : '';
    const conflictRow = conflict.includes(index);
    return (
      <div
        className={`import-row${conflictRow ? ' is-conflict' : ''}`}
        key={index}
        role="group"
        aria-label={`${operationsRu.fileLine} ${review.numbers[index]}`}
      >
        <input
          type="checkbox"
          aria-label={`${operationsRu.fileChoose}: ${review.numbers[index]}`}
          checked={selected.includes(index)}
          onChange={(event) => toggle(index, event.target.checked)}
        />
        <div className="import-row-body">
          <div className="import-row-head">
            <span className={`import-badge is-${info.classification}`}>{status}</span>
            <span className="import-row-title">
              {review.numbers[index]} · {r.name || ru.opTypes[r.kind as keyof typeof ru.opTypes]}
            </span>
            <strong>
              {r.kind === 'EXPENSE' ? '−' : '+'}
              {rubles(r.amount)}
            </strong>
          </div>
          <small>
            {formatDmy(r.date)} · {accountName} · {categoryName} · {r.done ? ru.performed : ru.plannedStatus}
          </small>
          {manuallyEdited && <small>{operationsRu.fileRuleManualEdited}</small>}
          {conflictRow && <b className="error">⚠ {operationsRu.fileConflictRow}</b>}
          {info.duplicate && !conflictRow && <b className="error">⚠ {operationsRu.fileDuplicate}</b>}
          {info.classification === 'already-recorded' && <small>{operationsRu.fileAlreadyHint}</small>}
          {info.classification === 'plan-match' && info.ambiguous && (
            <p className="import-warning" role="note">
              {operationsRu.fileAmbiguous}
            </p>
          )}
          {plan && (
            <>
              <dl className="import-compare">
                <div>
                  <dt>{operationsRu.fileFact}</dt>
                  <dd>
                    {formatDmy(r.date)} · {rubles(r.amount)}
                  </dd>
                  <dd>{accountName}</dd>
                  <dd>
                    {r.name || ru.opTypes[r.kind as keyof typeof ru.opTypes]}
                    {r.categoryId ? ' · ' + categoryName : ''}
                  </dd>
                </div>
                <div>
                  <dt>{operationsRu.filePlan}</dt>
                  <dd>
                    {formatDmy(plan.due)} · {rubles(plan.amount)}
                  </dd>
                  <dd>
                    {operationsRu.filePlanOutstanding} · {rubles(plan.outstanding)}
                  </dd>
                  <dd>
                    {planAccount} · {plan.name || ru.opTypes[plan.kind]}
                    {planCategory ? ' · ' + planCategory : ''}
                  </dd>
                  {plan.paid !== '0' && (
                    <dd>
                      {operationsRu.filePlanPaid} · {rubles(plan.paid)}
                    </dd>
                  )}
                  {plan.tags.length > 0 && <dd>{plan.tags.join(', ')}</dd>}
                </div>
              </dl>
              <small>
                {operationsRu.fileWhyMatch}: {plan.reasons.map((reason) => reasonLabels[reason]).join(' · ')}
                {dateDelta}
                {amountDeltaText}
              </small>
            </>
          )}
          {info.classification === 'plan-match' && (
            <fieldset className="import-options">
              <legend>{operationsRu.fileChoosePlan}</legend>
              {info.plans.map((option) => (
                <label className="import-option" key={option.id}>
                  <input
                    type="radio"
                    name={`import-plan-${groupId}-${index}`}
                    checked={decision.planId === option.id}
                    onChange={() => choosePlan(index, option.id)}
                  />
                  <span>
                    <strong>{option.name || ru.opTypes[option.kind]}</strong> · {formatDmy(option.due)} ·{' '}
                    {rubles(option.amount)} · {operationsRu.filePlanOutstanding} {rubles(option.outstanding)}
                    {option.id === info.suggestedPlanId && <> · {operationsRu.fileSuggested}</>}
                  </span>
                </label>
              ))}
              <label className="import-option">
                <input
                  type="radio"
                  name={`import-plan-${groupId}-${index}`}
                  checked={decision.planId === null}
                  onChange={() => choosePlan(index, null)}
                />
                <span>{operationsRu.fileKeepSeparate}</span>
              </label>
            </fieldset>
          )}
          {plan && less && (
            <fieldset className="import-options import-completion">
              <legend>{operationsRu.smallerAmount}</legend>
              <label className="import-option">
                <input
                  type="radio"
                  name={`import-completion-${groupId}-${index}`}
                  checked={decision.completion === 'partial'}
                  onChange={() => chooseCompletion(index, 'partial')}
                />
                <span>
                  {operationsRu.filePartialChoice} · {operationsRu.filePartialHint} {rubles(String(remainder))}
                </span>
              </label>
              <label className="import-option">
                <input
                  type="radio"
                  name={`import-completion-${groupId}-${index}`}
                  checked={decision.completion === 'finish'}
                  onChange={() => chooseCompletion(index, 'finish')}
                />
                <span>
                  {operationsRu.fileFinishChoice} · {operationsRu.fileFinishHint}
                </span>
              </label>
              {decision.completion === 'partial' && (
                <label className="import-next-date">
                  {operationsRu.fileNextDate}
                  <input
                    type="date"
                    value={decision.nextDate ?? ''}
                    min={r.date}
                    onChange={(event) => setNextDate(index, event.target.value)}
                  />
                </label>
              )}
            </fieldset>
          )}
          {plan && more && <small>{operationsRu.fileOverpayHint}</small>}
          {plan && !less && !more && <small>{operationsRu.fileExactHint}</small>}
          {info.classification === 'plan-match' && !plan && <small>{operationsRu.filePlanHint}</small>}
          {plan && <small>{operationsRu.filePlanKeeps}</small>}
          {!plan && info.rule && (
            <div className="import-rule">
              <small>
                <strong>
                  {operationsRu.fileRuleApplied}: «{info.rule.description}»
                </strong>
                {info.rule.appliedCategory &&
                  ` · ${operationsRu.fileRuleCategoryApplied}: ${categoryLabel(info.rule.categoryId)}`}
                {info.rule.appliedTags.length > 0 &&
                  ` · ${operationsRu.fileRuleTagsAdded}: ${info.rule.appliedTags.join(', ')}`}
                {info.rule.categorySkipped === 'protected' && ` · ${operationsRu.fileRuleCategoryProtected}`}
                {info.rule.categorySkipped === 'unavailable' && ` · ${operationsRu.fileRuleCategoryUnavailable}`}
              </small>
              {info.rule.overlapping.length > 0 && (
                <small>
                  {operationsRu.fileRuleOverlap}: {info.rule.overlapping.map((item) => item.description).join(', ')}
                </small>
              )}
              <small>
                {operationsRu.fileRuleBefore}: {categoryLabel(info.before.categoryId)} ·{' '}
                {tagsLabel(info.before.tags)}
              </small>
              <small>
                {operationsRu.fileRuleAfter}: {categoryLabel(info.result.categoryId)} ·{' '}
                {tagsLabel(info.result.tags)}
              </small>
            </div>
          )}
          {!plan && (
            <div className="import-row-fields">
              <label>
                {operationsRu.fileCategory}
                <select
                  aria-label={`${operationsRu.fileCategory}: ${operationsRu.fileLine} ${review.numbers[index]}`}
                  value={effectiveCategoryId ?? ''}
                  onChange={(event) => changeCategory(index, event.target.value)}
                >
                  <option value="">{ru.noCategory}</option>
                  {p.categories
                    .filter((category) => !category.archived)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {operationsRu.fileTags}
                <input
                  aria-label={`${operationsRu.fileTags}: ${operationsRu.fileLine} ${review.numbers[index]}`}
                  value={tagsText}
                  placeholder={operationsRu.fileTagsPlaceholder}
                  onChange={(event) => changeTags(index, event.target.value)}
                />
              </label>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (review) {
    const groups: ImportPreviewRow['classification'][] = ['already-recorded', 'plan-match', 'new'];
    const labels: Record<ImportPreviewRow['classification'], string> = {
      'already-recorded': operationsRu.fileStatusRecorded,
      'plan-match': operationsRu.fileStatusMatch,
      new: operationsRu.fileStatusNew,
    };
    const suggestion =
      suggestionDismissed || busy
        ? null
        : suggestImportRule(
            review.rows.map((row, index) => {
              const info = review.info[index]!;
              const edit = edits[index];
              return {
                index,
                kind: row.kind as 'INCOME' | 'EXPENSE',
                name: row.name ?? '',
                accountId: row.accountId || null,
                categoryId: edit?.categoryManual ? (edit.categoryId ?? null) : info.result.categoryId,
                tags: edit?.tagsManual ? (edit.tags ?? []) : info.result.tags,
                beforeCategoryId: info.before.categoryId,
                beforeTags: info.before.tags,
                manualCategory: edit?.categoryManual === true,
              };
            }),
            rules,
          );
    return (
      <div>
        <h3 ref={reviewHeading} tabIndex={-1} aria-describedby={current ? groupId : undefined}>
          {operationsRu.fileReview}
        </h3>
        {current && (
          <small id={groupId}>
            {operationsRu.profileApplied} · {current.name}
          </small>
        )}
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
          {groups.map((classification) => {
            const indices = review.info.flatMap((item, index) =>
              item.classification === classification ? [index] : [],
            );
            if (!indices.length) return null;
            const headingId = `${groupId}-${classification}`;
            return (
              <section className="import-group" key={classification} aria-labelledby={headingId}>
                <h4 id={headingId}>
                  {labels[classification]} <span className="import-count">{indices.length}</span>
                </h4>
                {indices.map((index) => renderRow(review.rows[index]!, index))}
              </section>
            );
          })}
        </div>
        {suggestion && (
          <section className="import-suggestion" aria-labelledby={`${groupId}-suggestion`}>
            <h4 id={`${groupId}-suggestion`}>{operationsRu.rulesSuggestionTitle}</h4>
            <p>
              {operationsRu.rulesSuggestionCondition}: «{suggestion.description}» · {ru.opTypes[suggestion.kind]} ·{' '}
              {suggestion.accountId ? accountLabel(suggestion.accountId) : operationsRu.rulesAnyAccount}
            </p>
            <p>
              {operationsRu.rulesSuggestionMatches}: {suggestion.count}
            </p>
            <div>
              <strong>{operationsRu.rulesSuggestionExamples}</strong>
              <ul className="import-suggestion-examples">
                {suggestion.examples.map((example) => (
                  <li key={example.index}>
                    <strong>{example.name}</strong>: {operationsRu.fileRuleBefore}{' '}
                    {categoryLabel(example.beforeCategoryId)} · {tagsLabel(example.beforeTags)} →{' '}
                    {operationsRu.fileRuleAfter} {categoryLabel(example.afterCategoryId)} ·{' '}
                    {tagsLabel(example.afterTags)}
                  </li>
                ))}
              </ul>
            </div>
            <small>{operationsRu.rulesSuggestionHint}</small>
            <div className="file-actions">
              <button type="button" disabled={busy} onClick={() => void saveSuggestion(suggestion)}>
                {operationsRu.rulesSuggestionSave}
              </button>
              <button type="button" className="plain" onClick={() => setSuggestionDismissed(true)}>
                {operationsRu.rulesSuggestionDecline}
              </button>
            </div>
          </section>
        )}
        {ruleNotice && (
          <p role="status" className="success">
            {ruleNotice}
          </p>
        )}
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
              requestAnimationFrame(() => fileInput.current?.focus());
              fail('');
              setConflict([]);
              setNegativeChallenge(undefined);
              setNegativeConfirmation(undefined);
            }}
          >
            {operationsRu.fileBack}
          </button>
          {conflict.length > 0 && (
            <button className="secondary" onClick={() => void refreshPreview()}>
              {operationsRu.fileReviewAgain}
            </button>
          )}
          <button disabled={busy || !selected.length} onClick={() => void commit(review)}>
            {operationsRu.fileAccept}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div hidden={!!review}>
      <label>
        {operationsRu.fileLabel}
        {profiles && (
          <input
            ref={fileInput}
            disabled={busy}
            type="file"
            accept=".csv,.xlsx"
            onChange={(e) => file(e.target.files?.[0])}
          />
        )}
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
            void load(() => book.load(+v), true, { old: book.old });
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
            void load(() => Promise.resolve(csv(raw, v as Separator)), false);
          }}
        >
          {Object.entries(operationsRu.fileSeparators).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </Picker>
      )}
      {!!profiles?.length && (
        <Picker
          name={operationsRu.profileLabel}
          value={profileId}
          set={(id) => {
            resetProfile(table);
            const item = profiles.find((row) => row.id === id);
            if (item) void applySettings(item, table, false, book?.old ?? false, raw);
          }}
        >
          <option value="">{operationsRu.profileManual}</option>
          {profiles.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </Picker>
      )}
      {warning && (
        <p role="alert" className="import-warning">
          {warning}
        </p>
      )}
      {table.length > 0 && (
        <>
          <label className="toggle">
            <input type="checkbox" checked={hasHeaders} onChange={(e) => setHeaders(e.target.checked)} />
            {operationsRu.profileHeaders}
          </label>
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
                    {accountTitle(a)}
                  </option>
                ))}
            </Picker>
            <Picker name={operationsRu.fileStatus} value={String(actual)} set={(v) => status(v === 'true')}>
              <option value="false">{ru.plannedStatus}</option>
              <option value="true">{ru.performed}</option>
            </Picker>
          </div>
          <small>{operationsRu.fileAccountHint}</small>
          <button disabled={busy || invalidMapping} onClick={() => void preview()}>
            {operationsRu.filePreview}
          </button>
        </>
      )}
      {(!!table.length || current) && (
        <>
          <label>
            {operationsRu.profileName}
            <input maxLength={80} value={profileName} onChange={(e) => nameProfile(e.target.value)} />
          </label>
          <div className="file-actions">
            {table.length > 0 && (
              <button
                className="secondary"
                disabled={busy || invalidMapping || !profileName.trim() || profileName.trim() === current?.name}
                onClick={() => void manage('create')}
              >
                {operationsRu.profileSave}
              </button>
            )}
            {current && (
              <>
                <button
                  className="secondary"
                  disabled={busy || !profileName.trim() || profileName.trim() === current.name}
                  onClick={() => void manage('rename')}
                >
                  {operationsRu.profileRename}
                </button>
                <button className="plain" disabled={busy} onClick={() => void manage('remove')}>
                  {operationsRu.profileRemove}
                </button>
              </>
            )}
          </div>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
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
  const [mode, open] = useState<'import' | 'export' | 'rules'>(),
    [id, pick] = useState(''),
    [busy, wait] = useState(false),
    [result, done] = useState<{ created: number; confirmed: number }>();
  const writable = props.portfolios.filter((p) => !p.archived && p.role !== 'VIEWER');
  const p = writable.find((p) => p.id === id);
  const title =
    mode === 'import'
      ? operationsRu.fileImport
      : mode === 'export'
        ? operationsRu.fileExport
        : operationsRu.rulesTitle;
  return (
    <>
      {writable.length > 0 && (
        <button
          className="secondary"
          onClick={() => {
            props.onOpenImport?.();
            pick(writable.find((p) => props.scope.includes(p))?.id ?? writable[0]!.id);
            done(undefined);
            open('import');
          }}
        >
          {operationsRu.fileImport}
        </button>
      )}
      <button className="secondary" onClick={() => open('export')}>
        {operationsRu.fileExport}
      </button>
      {writable.length > 0 && (
        <button
          className="secondary"
          onClick={() => {
            pick(writable.find((p) => props.scope.includes(p))?.id ?? writable[0]!.id);
            done(undefined);
            open('rules');
          }}
        >
          {operationsRu.rulesOpen}
        </button>
      )}
      {mode && (
        <Dialog
          close={() => {
            if (!busy) open(undefined);
          }}
        >
          <h2>{title}</h2>
          <fieldset className="file-panel" disabled={busy}>
            {mode === 'export' ? (
              <ExportPanel {...props} busy={busy} wait={wait} />
            ) : mode === 'rules' ? (
              <>
                <Picker name={operationsRu.rulesPortfolio} value={id} set={pick}>
                  {writable.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </Picker>
                {p ? (
                  <ImportRulesPanel key={p.id} p={p} wait={wait} busy={busy} />
                ) : (
                  <p>{operationsRu.fileNoAccess}</p>
                )}
              </>
            ) : result ? (
              <>
                {result.created > 0 && (
                  <p role="status">
                    {operationsRu.fileDone} · {result.created}
                  </p>
                )}
                {result.confirmed > 0 && (
                  <p role="status">
                    {operationsRu.fileConfirmed} · {result.confirmed}
                  </p>
                )}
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
                    finish={(summary) => {
                      done(summary);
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
