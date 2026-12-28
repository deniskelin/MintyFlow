import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import type { ResponseSchema } from './api';
import {
  dataArchiveConfirmInputSchema,
  dataArchiveExportInputSchema,
  dataArchiveImportPreviewResponseSchema,
  dataArchiveJobSchema,
  type DataArchiveConfirmInput,
  type DataArchiveCounts,
  type DataArchiveDecisionsInput,
  type DataArchiveExportInput,
  type DataArchiveImportPreview,
  type DataArchiveImportPreviewResponse,
  type DataArchiveItem,
  type DataArchiveItemState,
  type DataArchiveJob,
  type DataArchiveJobStatus,
  type DataArchivePolicy,
  type DataArchivePortfolioDecision,
  type DataArchivePreviewPortfolio,
} from './contracts';
import { PeriodPicker } from './date-picker';
import { Dialog } from './finance';
import { formatDmy, formatPeriod, type PeriodRange } from './period';
import { ru } from './ru';
import { settingsRu } from './settings-ru';
import { formatDateTime } from './timezone';
import { Button } from './ui';
import './data-archive.css';

const text = settingsRu.dataArchive;

export const ALL_TIME_UI_RANGE: PeriodRange = {
  mode: 'dates',
  from: '1900-01-01',
  to: '2999-12-31',
};

const activeExportStatuses = new Set<DataArchiveJobStatus>(['QUEUED', 'RUNNING']);
const activeImportStatuses = new Set<DataArchiveJobStatus>(['QUEUED', 'RUNNING', 'APPLYING']);
const archiveBase = '/api/account/data-archive';

export class DataArchiveRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(code ?? `HTTP ${status}`);
    this.name = 'DataArchiveRequestError';
  }
}

export function formatMessage(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

function lookupCode(tables: readonly Readonly<Record<string, string>>[], code: string): string | undefined {
  for (const table of tables) {
    if (Object.hasOwn(table, code)) {
      const value = table[code];
      if (value) return value;
    }
  }
  return undefined;
}

export function dataArchiveErrorText(error: unknown): string {
  if (error instanceof DataArchiveRequestError) {
    if (error.code) {
      const mapped = lookupCode([text.errorCodes], error.code);
      if (mapped) return mapped;
    }
    const status = error.status;
    if (status === 0) return text.errorCodes.NETWORK;
    if (status === 401) return text.errorCodes.UNAUTHORIZED;
    if (status === 403) return text.errorCodes.FORBIDDEN;
    if (status === 404 || status === 410) return text.errorCodes.NOT_FOUND;
    if (status === 409) return text.errorCodes.CONFLICT;
    if (status === 413) return text.errorCodes.TOO_LARGE;
    if (status === 429) return text.errorFallback;
  }
  return text.errorFallback;
}

export function reasonLabel(code: string | null | undefined): string {
  if (!code) return '';
  return lookupCode([text.errorCodes], code) ?? code;
}

export const jobStatusLabel = (status: DataArchiveJobStatus): string => text.statuses[status];
export const itemStateLabel = (state: DataArchiveItemState): string => text.itemStates[state];

function formatCount(value: number): string {
  return new Intl.NumberFormat('ru-RU').format(value);
}

export function formatArchiveSize(value: string | null): string {
  if (!value) return '';
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const n = (v: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(v);
  if (bytes < 1024) return `${n(bytes)} ${text.units.bytes}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${n(kb)} ${text.units.kb}`;
  const mb = kb / 1024;
  return `${n(mb < 1024 ? mb : mb / 1024)} ${mb < 1024 ? text.units.mb : text.units.gb}`;
}

function sumNumericRecord(value: unknown): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  let sum = 0;
  let found = false;
  for (const item of Object.values(value as Record<string, unknown>)) {
    if (typeof item === 'number' && Number.isFinite(item) && item >= 0) {
      sum += item;
      found = true;
    }
  }
  return found ? sum : null;
}

export function extractRecordCount(result: unknown): number | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const record = result as Record<string, unknown>;
  for (const key of ['records', 'totalRecords', 'recordCount', 'total']) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  }
  for (const key of ['entityCounts', 'counts', 'byEntity']) {
    const sum = sumNumericRecord(record[key]);
    if (sum !== null) return sum;
  }
  return null;
}

export type ItemResultCounts = { created: number; unchanged: number; replaced: number; skipped: number };

export function extractItemResultCounts(result: unknown): ItemResultCounts | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const record = result as Record<string, unknown>;
  const keys = ['created', 'unchanged', 'replaced', 'skipped'] as const;
  const counts: Partial<ItemResultCounts> = {};
  let found = false;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      counts[key] = value;
      found = true;
    }
  }
  if (!found) return record.counts ? extractItemResultCounts(record.counts) : null;
  return {
    created: counts.created ?? 0,
    unchanged: counts.unchanged ?? 0,
    replaced: counts.replaced ?? 0,
    skipped: counts.skipped ?? 0,
  };
}

export function exportInputForPeriod(period: PeriodRange | null): DataArchiveExportInput {
  return period ? { from: period.from, to: period.to } : { from: null, to: null };
}

export function effectivePortfolioDecision(
  portfolio: DataArchivePreviewPortfolio,
  defaultPolicy: DataArchivePolicy,
  decisions: Readonly<Record<string, DataArchivePortfolioDecision>>,
): DataArchivePortfolioDecision {
  return decisions[portfolio.portfolioId] ?? defaultPolicy;
}

export function portfolioIsBlocked(portfolio: DataArchivePreviewPortfolio): boolean {
  return portfolio.state !== 'READY' || portfolio.ownership === 'UNAVAILABLE';
}

export function blockedPortfoliosMissingExclusion(
  preview: DataArchiveImportPreview,
  defaultPolicy: DataArchivePolicy,
  decisions: Readonly<Record<string, DataArchivePortfolioDecision>>,
): DataArchivePreviewPortfolio[] {
  return preview.portfolios.filter(
    (p) => portfolioIsBlocked(p) && effectivePortfolioDecision(p, defaultPolicy, decisions) !== 'EXCLUDE',
  );
}

export function replacedImportPortfolios(
  preview: DataArchiveImportPreview,
  defaultPolicy: DataArchivePolicy,
  decisions: Readonly<Record<string, DataArchivePortfolioDecision>>,
): DataArchivePreviewPortfolio[] {
  return preview.portfolios.filter(
    (p) => !portfolioIsBlocked(p) && effectivePortfolioDecision(p, defaultPolicy, decisions) === 'REPLACE',
  );
}

export function buildImportDecisions(
  defaultPolicy: DataArchivePolicy,
  decisions: Readonly<Record<string, DataArchivePortfolioDecision>>,
  profile: 'APPLY' | 'SKIP',
): DataArchiveDecisionsInput {
  const portfolios: Record<string, DataArchivePortfolioDecision> = {};
  for (const [portfolioId, decision] of Object.entries(decisions)) {
    if (decision) portfolios[portfolioId] = decision;
  }
  const result: DataArchiveDecisionsInput = { defaultPolicy, profile };
  if (Object.keys(portfolios).length > 0) result.portfolios = portfolios;
  return result;
}

async function responseError(response: Response): Promise<DataArchiveRequestError> {
  let code: string | null = null;
  try {
    const payload: unknown = await response.json();
    if (payload && typeof payload === 'object' && 'code' in payload) {
      const value = (payload as { code?: unknown }).code;
      if (typeof value === 'string' && value) code = value;
    }
  } catch {
    /* Non-JSON response. */
  }
  return new DataArchiveRequestError(response.status, code);
}

async function request<T>(
  url: string,
  init: RequestInit,
  schema?: ResponseSchema<T>,
  timeoutMs = 20000,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new DataArchiveRequestError(0, null);
  }
  if (!response.ok) throw await responseError(response);
  if (!schema) return undefined as T;
  if (response.status === 204) throw new DataArchiveRequestError(response.status, 'VALIDATION_ERROR');
  try {
    const payload: unknown = await response.json();
    return schema.parse(payload);
  } catch {
    throw new DataArchiveRequestError(response.status, 'VALIDATION_ERROR');
  }
}

const json = (method: string, body?: object): RequestInit => ({
  method,
  ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
});

const jobUrl = (kind: 'exports' | 'imports', id: string) => `${archiveBase}/${kind}/${encodeURIComponent(id)}`;

export function createArchiveExport(input: DataArchiveExportInput): Promise<DataArchiveJob> {
  return request(
    `${archiveBase}/exports`,
    json('POST', dataArchiveExportInputSchema.parse(input)),
    dataArchiveJobSchema,
  );
}

export const getArchiveExport = (jobId: string): Promise<DataArchiveJob> =>
  request(jobUrl('exports', jobId), json('GET'), dataArchiveJobSchema);

export const cancelArchiveExport = (jobId: string): Promise<void> =>
  request(jobUrl('exports', jobId), json('DELETE'));

export function previewArchiveImport(file: Blob, timeoutMs = 120000): Promise<DataArchiveImportPreviewResponse> {
  return request(
    `${archiveBase}/imports/preview`,
    { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file },
    dataArchiveImportPreviewResponseSchema,
    timeoutMs,
  );
}

export function confirmArchiveImport(input: DataArchiveConfirmInput): Promise<DataArchiveJob> {
  return request(
    `${archiveBase}/imports/confirm`,
    json('POST', dataArchiveConfirmInputSchema.parse(input)),
    dataArchiveJobSchema,
  );
}

export const getArchiveImport = (jobId: string): Promise<DataArchiveJob> =>
  request(jobUrl('imports', jobId), json('GET'), dataArchiveJobSchema);

export const resumeArchiveImport = (jobId: string): Promise<DataArchiveJob> =>
  request(`${jobUrl('imports', jobId)}/resume`, json('POST', {}), dataArchiveJobSchema);

export const cancelArchiveImport = (jobId: string): Promise<void> =>
  request(jobUrl('imports', jobId), json('DELETE'));

const storageKey = (userId: string, suffix: 'export' | 'import' | 'token') =>
  `mintyflow:data-archive:${userId}:${suffix}`;

function readStored(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* Storage unavailable: keep state in memory only. */
  }
}

function isMissingJobError(error: unknown): boolean {
  if (!(error instanceof DataArchiveRequestError)) return false;
  return error.status === 404 || error.status === 410 || error.code === 'NOT_FOUND' || error.code === 'EXPIRED';
}

function formatMoment(value: string | null): string {
  if (!value) return '';
  return formatDateTime(value, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatOperationPeriod(period: { from: string | null; to: string | null }): string {
  if (period.from === null && period.to === null) return ru.presetAllTime;
  if (period.from && period.to) return formatPeriod({ mode: 'dates', from: period.from, to: period.to });
  return formatDmy(period.from ?? period.to ?? '');
}

function Meta({ entries }: { entries: readonly (readonly [string, string])[] }) {
  const rows = entries.filter(([, value]) => value !== '');
  if (rows.length === 0) return null;
  return (
    <dl className="data-archive-meta">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function formatInlineCounts(counts: DataArchiveCounts): string {
  return formatMessage(text.importResultCounts, {
    created: formatCount(counts.created),
    replaced: formatCount(counts.replaced),
    unchanged: formatCount(counts.unchanged),
    skipped: formatCount(counts.skipped),
  });
}

export function ExportJobCard({
  job,
  offline,
  busy,
  onCancel,
}: {
  job: DataArchiveJob;
  offline?: boolean;
  busy?: boolean;
  onCancel?: () => void;
}) {
  const active = activeExportStatuses.has(job.status);
  const ready = job.status === 'READY';
  const recordCount = extractRecordCount(job.result);
  const failure = job.status === 'FAILED' || job.status === 'EXPIRED';
  return (
    <article className="data-archive-job">
      <p className="data-archive-status" role="status" aria-live="polite">
        {jobStatusLabel(job.status)}
      </p>
      {active && onCancel && (
        <div className="data-archive-actions">
          <Button variant="secondary" disabled={offline || busy} onClick={onCancel}>
            {ru.cancel}
          </Button>
        </div>
      )}
      {ready && (
        <>
          <Meta
            entries={[
              [text.exportFile, job.fileName ?? ''],
              [text.exportSize, formatArchiveSize(job.fileSize)],
              [text.exportCreatedAt, formatMoment(job.updatedAt || job.createdAt)],
              [text.exportRecords, recordCount === null ? '' : formatCount(recordCount)],
              [text.exportExpires, formatMoment(job.expiresAt)],
            ]}
          />
          <div className="data-archive-actions">
            <a
              className="button button-primary"
              href={`${jobUrl('exports', job.id)}/download`}
              download={job.fileName ?? ''}
            >
              {text.exportDownload}
            </a>
          </div>
          <p className="data-archive-warning" role="note">
            {text.exportWarning}
          </p>
        </>
      )}
      {failure && (
        <p role="alert" className="error">
          {reasonLabel(job.errorCode) || text.errorFallback}
        </p>
      )}
    </article>
  );
}

export type ImportPreviewViewProps = {
  preview: DataArchiveImportPreview;
  defaultPolicy: DataArchivePolicy;
  portfolioDecisions: Readonly<Record<string, DataArchivePortfolioDecision>>;
  profileDecision: 'APPLY' | 'SKIP';
  disabled?: boolean;
  onDefaultPolicy?: ((policy: DataArchivePolicy) => void) | undefined;
  onPortfolioDecision?: ((portfolioId: string, decision: DataArchivePortfolioDecision | '') => void) | undefined;
  onProfileDecision?: ((decision: 'APPLY' | 'SKIP') => void) | undefined;
};

export function ImportPreviewView({
  preview,
  defaultPolicy,
  portfolioDecisions,
  profileDecision,
  disabled = false,
  onDefaultPolicy,
  onPortfolioDecision,
  onProfileDecision,
}: ImportPreviewViewProps) {
  const blockedMissing = blockedPortfoliosMissingExclusion(preview, defaultPolicy, portfolioDecisions);
  const replaced = replacedImportPortfolios(preview, defaultPolicy, portfolioDecisions);
  const shared = replaced.filter((p) => p.ownership === 'SHARED');
  const names = (items: DataArchivePreviewPortfolio[]) => items.map((p) => p.name).join(', ');
  return (
    <div className="data-archive-preview">
      <section className="data-archive-summary" aria-label={text.importPreviewTitle}>
        <Meta
          entries={[
            [text.importArchiveDate, formatMoment(preview.createdAt)],
            [text.importAppVersion, preview.applicationVersion],
            [text.importPeriod, formatOperationPeriod(preview.operationPeriod)],
          ]}
        />
        {preview.relatedOperations > 0 && (
          <p>{formatMessage(text.importRelated, { count: formatCount(preview.relatedOperations) })}</p>
        )}
        <p>
          {formatMessage(text.importFamilySkipped, {
            pledges: formatCount(preview.profilesSkipped.pledges),
            links: formatCount(preview.profilesSkipped.links),
          })}
        </p>
        {preview.scenariosExcluded > 0 && (
          <p>{formatMessage(text.importScenariosExcluded, { count: formatCount(preview.scenariosExcluded) })}</p>
        )}
      </section>

      <fieldset className="data-archive-decisions" disabled={disabled}>
        <legend>{text.policyLegend}</legend>
        {(['KEEP', 'REPLACE'] as const).map((policy) => (
          <label key={policy} className="data-archive-radio">
            <input
              type="radio"
              name="data-archive-default-policy"
              value={policy}
              checked={defaultPolicy === policy}
              onChange={() => onDefaultPolicy?.(policy)}
            />
            <span>
              <strong>{policy === 'KEEP' ? text.policyKEEP : text.policyREPLACE}</strong>
            </span>
          </label>
        ))}
        <label className="data-archive-check">
          <input
            type="checkbox"
            checked={profileDecision === 'APPLY'}
            onChange={(event) => onProfileDecision?.(event.target.checked ? 'APPLY' : 'SKIP')}
          />
          <span>
            <strong>{text.profileApply}</strong>
          </span>
        </label>
      </fieldset>

      {replaced.length > 0 && (
        <div className="data-archive-warning" role="note">
          <h4>{text.replaceWarningTitle}</h4>
          <p>{text.replaceWarning}</p>
          <p>{formatMessage(text.replacePortfolios, { names: names(replaced) })}</p>
          {shared.length > 0 && <p>{formatMessage(text.sharedReplaceWarning, { names: names(shared) })}</p>}
        </div>
      )}
      {blockedMissing.length > 0 && (
        <p className="error" role="alert">
          {text.portfolioMustExclude}
        </p>
      )}

      <section className="data-archive-portfolios" aria-label={text.importPortfolios}>
        <h4>{text.importPortfolios}</h4>
        {preview.portfolios.map((p) => {
          const blocked = portfolioIsBlocked(p);
          const excluded = effectivePortfolioDecision(p, defaultPolicy, portfolioDecisions) === 'EXCLUDE';
          const conflicts = Object.entries(p.conflicts)
            .filter(([, value]) => value > 0)
            .map(
              ([key, value]) => `${text.entities[key as keyof typeof text.entities] ?? key}: ${formatCount(value)}`,
            )
            .join(', ');
          return (
            <article key={p.portfolioId} className={'data-archive-portfolio' + (blocked ? ' is-blocked' : '')}>
              <header className="data-archive-portfolio-head">
                <h5>{p.name}</h5>
                <div>
                  <span className="badge">{text.portfolioStates[p.state]}</span>{' '}
                  <span className="badge">{text.ownership[p.ownership]}</span>
                  {p.archived && <span className="badge">{settingsRu.auditUi.portfolioStatuses.ARCHIVED}</span>}
                  {p.inTrash && <span className="badge">{settingsRu.auditUi.portfolioStatuses.TRASHED}</span>}
                </div>
              </header>
              {p.reason && (
                <p>
                  {text.importReason}: {reasonLabel(p.reason)}
                </p>
              )}
              <p>{formatInlineCounts(p.counts)}</p>
              {conflicts && (
                <p>
                  {text.importConflicts}: {conflicts}
                </p>
              )}
              {p.uniqueCollisions.length > 0 && (
                <div className="data-archive-collisions">
                  <h5>{text.importCollisions}</h5>
                  <ul>
                    {p.uniqueCollisions.map((c, index) => (
                      <li key={`${c.entity}-${c.field}-${c.incomingId}-${index}`}>
                        {c.entity} · {text.importCollisionField}: {c.field} · {text.importCollisionIncoming}:{' '}
                        <code>{c.incomingId}</code> · {text.importCollisionExisting}: <code>{c.existingId}</code>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {p.warnings.length > 0 && (
                <div className="data-archive-warning" role="note">
                  <h5>{text.importWarnings}</h5>
                  <ul>
                    {p.warnings.map((warning, index) => (
                      <li key={`${warning}-${index}`}>{reasonLabel(warning)}</li>
                    ))}
                  </ul>
                </div>
              )}
              <label className="data-archive-decision">
                {text.portfolioDecision}
                <select
                  aria-label={`${text.portfolioDecision}: ${p.name}`}
                  value={portfolioDecisions[p.portfolioId] ?? ''}
                  disabled={disabled}
                  onChange={(event) => {
                    const value = event.target.value;
                    onPortfolioDecision?.(
                      p.portfolioId,
                      value === 'KEEP' || value === 'REPLACE' || value === 'EXCLUDE' ? value : '',
                    );
                  }}
                >
                  <option value="">
                    {blocked
                      ? text.decisionRequired
                      : defaultPolicy === 'KEEP'
                        ? text.portfolioDefaultKeep
                        : text.portfolioDefaultReplace}
                  </option>
                  {!blocked && <option value="KEEP">{text.decisionKEEP}</option>}
                  {!blocked && <option value="REPLACE">{text.decisionREPLACE}</option>}
                  <option value="EXCLUDE">{text.decisionEXCLUDE}</option>
                </select>
              </label>
              {blocked && !excluded && (
                <p className="error" role="alert">
                  {text.portfolioMustExclude}
                </p>
              )}
              {excluded && <p>{text.portfolioExcluded}</p>}
            </article>
          );
        })}
      </section>
    </div>
  );
}

function itemLabel(item: DataArchiveItem, preview: DataArchiveImportPreview | null): string {
  if (item.kind === 'PROFILE') return text.importProfileItem;
  if (item.portfolioId) {
    const portfolio = preview?.portfolios.find((p) => p.portfolioId === item.portfolioId);
    return portfolio?.name ?? `${text.importPortfolioItem} ${item.portfolioId}`;
  }
  return text.importPortfolioItem;
}

export function ImportJobCard({
  job,
  preview,
  offline,
  busy,
  onResume,
  onCancel,
  onReset,
}: {
  job: DataArchiveJob;
  preview?: DataArchiveImportPreview | null;
  offline?: boolean;
  busy?: boolean;
  onResume?: () => void;
  onCancel?: () => void;
  onReset?: () => void;
}) {
  const pending = job.items.some((item) => item.state === 'PENDING');
  const canResume = (job.status === 'INTERRUPTED' || job.status === 'PARTIAL') && pending;
  const active = activeImportStatuses.has(job.status);
  const canCancel =
    !offline &&
    (active ||
      job.status === 'AWAITING_CONFIRM' ||
      ((job.status === 'INTERRUPTED' || job.status === 'PARTIAL') && pending));
  const canReset =
    job.status === 'SUCCEEDED' ||
    job.status === 'FAILED' ||
    job.status === 'CONFLICT' ||
    job.status === 'CANCELLED' ||
    job.status === 'EXPIRED' ||
    job.status === 'AWAITING_CONFIRM' ||
    ((job.status === 'INTERRUPTED' || job.status === 'PARTIAL') && !pending);
  const note =
    job.status === 'CONFLICT'
      ? text.importConflict
      : job.status === 'EXPIRED'
        ? text.importExpired
        : job.status === 'INTERRUPTED'
          ? text.importInterrupted
          : job.status === 'PARTIAL'
            ? text.importPartialNote
            : job.status === 'SUCCEEDED'
              ? text.importSucceeded
              : job.status === 'FAILED'
                ? text.importFailed
                : job.status === 'CANCELLED'
                  ? text.importCancelled
                  : job.status === 'AWAITING_CONFIRM'
                    ? text.importTokenMissing
                    : '';
  const jobPreview = job.preview ?? preview ?? null;
  return (
    <article className="data-archive-job">
      <p className="data-archive-status" role="status" aria-live="polite">
        {jobStatusLabel(job.status)}
      </p>
      {note && <p role={job.status === 'FAILED' || job.status === 'CONFLICT' ? 'alert' : 'status'}>{note}</p>}
      {job.errorCode && (
        <p className="error" role="alert">
          {reasonLabel(job.errorCode)}
        </p>
      )}
      {(canResume || canCancel || canReset) && (
        <div className="data-archive-actions">
          {canResume && onResume && (
            <Button variant="primary" disabled={offline || busy} onClick={onResume}>
              {text.importResume}
            </Button>
          )}
          {canCancel && onCancel && (
            <Button variant="secondary" disabled={offline || busy} onClick={onCancel}>
              {text.importCancel}
            </Button>
          )}
          {canReset && onReset && (
            <Button variant="secondary" disabled={busy} onClick={onReset}>
              {text.importNewArchive}
            </Button>
          )}
        </div>
      )}
      {job.items.length > 0 && (
        <section className="data-archive-items" aria-label={text.importItems}>
          <h5>{text.importItems}</h5>
          <ul>
            {job.items.map((item) => {
              const counts = extractItemResultCounts(item.result);
              return (
                <li key={`${item.kind}-${item.targetKey}-${item.attemptNo}`} className="data-archive-item">
                  <div className="data-archive-item-head">
                    <strong>{itemLabel(item, jobPreview)}</strong>
                    <span className="badge">{itemStateLabel(item.state)}</span>
                  </div>
                  {item.errorCode && (
                    <p className="error">
                      {text.importFailed}: {reasonLabel(item.errorCode)}
                    </p>
                  )}
                  {counts && (
                    <p>
                      {formatMessage(text.importResultCounts, {
                        created: formatCount(counts.created),
                        replaced: formatCount(counts.replaced),
                        unchanged: formatCount(counts.unchanged),
                        skipped: formatCount(counts.skipped),
                      })}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </article>
  );
}

export type DataArchiveProps = {
  userId: string;
  offline?: boolean;
  hasPassword?: boolean;
};

export function DataArchive({ userId, offline = false, hasPassword = true }: DataArchiveProps) {
  const [period, setPeriod] = useState<PeriodRange | null>(null);
  const [exportJob, setExportJob] = useState<DataArchiveJob | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [previewState, setPreviewState] = useState<{
    jobId: string;
    token: string;
    preview: DataArchiveImportPreview;
  } | null>(null);
  const [importPreview, setImportPreview] = useState<DataArchiveImportPreview | null>(null);
  const [defaultPolicy, setDefaultPolicy] = useState<DataArchivePolicy>('KEEP');
  const [portfolioDecisions, setPortfolioDecisions] = useState<Record<string, DataArchivePortfolioDecision>>({});
  const [profileDecision, setProfileDecision] = useState<'APPLY' | 'SKIP'>('APPLY');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [importJob, setImportJob] = useState<DataArchiveJob | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const importHeading = useRef<HTMLHeadingElement>(null);
  const lastImportId = useRef<string | null>(null);
  const focusImportAfterCancel = useRef(false);

  const exportKey = storageKey(userId, 'export');
  const importKey = storageKey(userId, 'import');
  const tokenKey = storageKey(userId, 'token');

  useEffect(() => {
    if (offline) return undefined;
    const exportId = readStored(exportKey);
    const importId = readStored(importKey);
    const token = readStored(tokenKey);
    if (!exportId && !importId) return undefined;
    let cancelled = false;
    void (async () => {
      if (exportId) {
        try {
          const job = await getArchiveExport(exportId);
          if (!cancelled) setExportJob(job);
        } catch (error) {
          if (isMissingJobError(error)) writeStored(exportKey, null);
        }
      }
      if (importId) {
        try {
          const job = await getArchiveImport(importId);
          if (!cancelled) {
            if (job.status === 'AWAITING_CONFIRM' && job.preview && token) {
              setPreviewState({ jobId: job.id, token, preview: job.preview });
              setImportPreview(job.preview);
            } else {
              setImportJob(job);
              setImportPreview(job.preview ?? null);
            }
          }
        } catch (error) {
          if (isMissingJobError(error)) {
            writeStored(importKey, null);
            writeStored(tokenKey, null);
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [offline, userId, exportKey, importKey, tokenKey]);

  useEffect(() => {
    if (!exportJob || offline || !activeExportStatuses.has(exportJob.status)) return undefined;
    const id = exportJob.id;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = await getArchiveExport(id);
        if (cancelled) return;
        setExportJob(next);
        if (activeExportStatuses.has(next.status)) timer = setTimeout(() => void poll(), 1200);
      } catch {
        if (!cancelled) timer = setTimeout(() => void poll(), 2000);
      }
    };
    timer = setTimeout(() => void poll(), 800);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [exportJob, offline]);

  useEffect(() => {
    if (!importJob || offline || !activeImportStatuses.has(importJob.status)) return undefined;
    const id = importJob.id;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = await getArchiveImport(id);
        if (cancelled) return;
        setImportJob(next);
        if (activeImportStatuses.has(next.status)) timer = setTimeout(() => void poll(), 1200);
      } catch {
        if (!cancelled) timer = setTimeout(() => void poll(), 2000);
      }
    };
    timer = setTimeout(() => void poll(), 800);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [importJob, offline]);

  useEffect(() => {
    if (importJob && (lastImportId.current !== importJob.id || focusImportAfterCancel.current)) {
      lastImportId.current = importJob.id;
      focusImportAfterCancel.current = false;
      importHeading.current?.focus({ preventScroll: true });
    }
    if (!importJob) lastImportId.current = null;
  }, [importJob]);

  const applyPeriod = (next: PeriodRange) => {
    const isAll = next.mode === 'dates' && next.from === ALL_TIME_UI_RANGE.from && next.to === ALL_TIME_UI_RANGE.to;
    setPeriod(isAll ? null : next);
  };

  async function startExport() {
    if (offline) return;
    setExportError('');
    setExportBusy(true);
    try {
      const job = await createArchiveExport(dataArchiveExportInputSchema.parse(exportInputForPeriod(period)));
      setExportJob(job);
      writeStored(exportKey, job.id);
    } catch (error) {
      setExportError(dataArchiveErrorText(error));
    } finally {
      setExportBusy(false);
    }
  }

  async function cancelExport() {
    if (!exportJob || offline) return;
    setExportError('');
    setExportBusy(true);
    try {
      await cancelArchiveExport(exportJob.id);
      setExportJob({ ...exportJob, status: 'CANCELLED', updatedAt: new Date().toISOString() });
    } catch (error) {
      setExportError(dataArchiveErrorText(error));
    } finally {
      setExportBusy(false);
    }
  }

  function chooseFile(next: File | null) {
    setPreviewError('');
    setFile(next);
  }

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    if (!offline) chooseFile(event.dataTransfer.files[0] ?? null);
  };

  async function submitPreview() {
    if (offline || !file) return;
    setPreviewError('');
    setPreviewBusy(true);
    try {
      const response = await previewArchiveImport(file);
      setPreviewState({ jobId: response.jobId, token: response.token, preview: response.preview });
      setImportPreview(response.preview);
      setDefaultPolicy('KEEP');
      setPortfolioDecisions({});
      setProfileDecision('APPLY');
      setImportJob(null);
      setImportError('');
      setConfirmError('');
      setConfirmOpen(false);
      writeStored(importKey, response.jobId);
      writeStored(tokenKey, response.token);
    } catch (error) {
      setPreviewError(dataArchiveErrorText(error));
    } finally {
      setPreviewBusy(false);
    }
  }

  function resetImport() {
    setFile(null);
    setPreviewError('');
    setPreviewState(null);
    setImportPreview(null);
    setImportJob(null);
    setImportError('');
    setDefaultPolicy('KEEP');
    setPortfolioDecisions({});
    setProfileDecision('APPLY');
    setConfirmError('');
    setConfirmOpen(false);
    setCancelOpen(false);
    writeStored(importKey, null);
    writeStored(tokenKey, null);
  }

  async function submitConfirm(password: string, code: string) {
    if (!previewState || offline) return;
    setConfirmBusy(true);
    setConfirmError('');
    try {
      const job = await confirmArchiveImport({
        jobId: previewState.jobId,
        token: previewState.token,
        decisions: buildImportDecisions(defaultPolicy, portfolioDecisions, profileDecision),
        ...(password ? { password } : {}),
        ...(code.trim() ? { code: code.trim() } : {}),
      });
      setImportPreview(previewState.preview);
      setConfirmOpen(false);
      setPreviewState(null);
      setImportJob(job);
      setImportError('');
      writeStored(importKey, job.id);
      writeStored(tokenKey, null);
    } catch (error) {
      setConfirmError(
        error instanceof DataArchiveRequestError && (error.status === 400 || error.status === 401)
          ? ru.confirmError
          : dataArchiveErrorText(error),
      );
    } finally {
      setConfirmBusy(false);
    }
  }

  function submitConfirmForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const rawPassword = values.get('password');
    const rawCode = values.get('code');
    void submitConfirm(
      typeof rawPassword === 'string' ? rawPassword : '',
      typeof rawCode === 'string' ? rawCode : '',
    );
  }

  async function resumeImport() {
    if (!importJob || offline) return;
    setImportBusy(true);
    setImportError('');
    try {
      const job = await resumeArchiveImport(importJob.id);
      setImportJob(job);
      writeStored(importKey, job.id);
    } catch (error) {
      if (error instanceof DataArchiveRequestError && (error.status === 409 || error.code === 'CONFLICT')) {
        setImportJob({
          ...importJob,
          status: 'CONFLICT',
          errorCode: 'CONFLICT',
          updatedAt: new Date().toISOString(),
        });
      } else {
        setImportError(dataArchiveErrorText(error));
      }
    } finally {
      setImportBusy(false);
    }
  }

  async function cancelImport() {
    if (!importJob || offline) return;
    setImportBusy(true);
    try {
      await cancelArchiveImport(importJob.id);
      focusImportAfterCancel.current = true;
      setImportJob({ ...importJob, status: 'CANCELLED', updatedAt: new Date().toISOString() });
      writeStored(tokenKey, null);
    } catch (error) {
      setImportError(dataArchiveErrorText(error));
    } finally {
      setCancelOpen(false);
      setImportBusy(false);
    }
  }

  const blockedMissing = previewState
    ? blockedPortfoliosMissingExclusion(previewState.preview, defaultPolicy, portfolioDecisions)
    : [];
  const replaced = previewState
    ? replacedImportPortfolios(previewState.preview, defaultPolicy, portfolioDecisions)
    : [];

  return (
    <section className="security data-archive" aria-labelledby="data-archive-title">
      <h2 id="data-archive-title" className="settings-section-title" tabIndex={-1}>
        {text.title}
      </h2>
      <p className="settings-section-hint">{text.intro}</p>
      {offline && (
        <p className="data-archive-offline" role="status">
          {text.offline}
        </p>
      )}

      <section className="data-archive-block" aria-labelledby="data-archive-export-title">
        <h3 id="data-archive-export-title" className="settings-subtitle">
          {text.exportTitle}
        </h3>
        <p>{text.exportLead}</p>
        <fieldset className="data-archive-fieldset" disabled={offline}>
          <label className="data-archive-period-label">
            {text.exportPeriod}
            <PeriodPicker
              value={period ?? ALL_TIME_UI_RANGE}
              onApply={applyPeriod}
              onReset={() => setPeriod(null)}
              canReset={period !== null}
              ariaLabel={text.exportPeriod}
              allowAllTime
              allTime={ALL_TIME_UI_RANGE}
              allTimeSelected={period === null}
            />
          </label>
        </fieldset>
        <p>{text.exportPeriodHint}</p>
        <div className="data-archive-actions">
          <Button variant="primary" loading={exportBusy} disabled={offline} onClick={() => void startExport()}>
            {exportBusy ? ru.wait : text.exportSubmit}
          </Button>
        </div>
        {exportError && (
          <p className="error" role="alert">
            {exportError}
          </p>
        )}
        {exportJob && (
          <div className="data-archive-job-wrap">
            <ExportJobCard
              job={exportJob}
              offline={offline}
              busy={exportBusy}
              onCancel={() => void cancelExport()}
            />
          </div>
        )}
      </section>

      <section className="data-archive-block" aria-labelledby="data-archive-import-title">
        <h3 id="data-archive-import-title" className="settings-subtitle">
          {text.importTitle}
        </h3>
        <p>{text.importLead}</p>
        {!previewState && !importJob && (
          <>
            <label
              className="data-archive-drop"
              htmlFor="data-archive-file-input"
              onDragOver={(event) => {
                if (!offline) event.preventDefault();
              }}
              onDrop={onDrop}
            >
              <span>{text.importDrop}</span>
              <input
                id="data-archive-file-input"
                type="file"
                accept=".zip,application/zip"
                aria-label={text.importFile}
                disabled={offline || previewBusy}
                onChange={(event: ChangeEvent<HTMLInputElement>) => chooseFile(event.target.files?.[0] ?? null)}
              />
            </label>
            {file && (
              <p className="data-archive-selected">
                {formatMessage(text.importSelected, { name: file.name })}
                {file.size > 0 && ` · ${formatArchiveSize(String(file.size))}`}
              </p>
            )}
            <div className="data-archive-actions">
              <Button
                variant="primary"
                loading={previewBusy}
                disabled={offline || !file}
                onClick={() => void submitPreview()}
              >
                {previewBusy ? ru.wait : text.importPreview}
              </Button>
            </div>
            {previewError && (
              <p className="error" role="alert">
                {previewError}
              </p>
            )}
          </>
        )}

        {previewState && (
          <div className="data-archive-preview-wrap">
            <h3 className="settings-subtitle">{text.importPreviewTitle}</h3>
            <ImportPreviewView
              preview={previewState.preview}
              defaultPolicy={defaultPolicy}
              portfolioDecisions={portfolioDecisions}
              profileDecision={profileDecision}
              disabled={offline || confirmBusy}
              onDefaultPolicy={setDefaultPolicy}
              onPortfolioDecision={(portfolioId, decision) =>
                setPortfolioDecisions((current) => {
                  const next = { ...current };
                  if (decision === '') delete next[portfolioId];
                  else next[portfolioId] = decision;
                  return next;
                })
              }
              onProfileDecision={setProfileDecision}
            />
            <div className="data-archive-actions">
              <Button
                variant="primary"
                disabled={offline || blockedMissing.length > 0 || confirmBusy}
                onClick={() => {
                  setConfirmError('');
                  setConfirmOpen(true);
                }}
              >
                {text.confirmImport}
              </Button>
              <Button variant="secondary" disabled={confirmBusy} onClick={resetImport}>
                {text.importCancel}
              </Button>
            </div>
          </div>
        )}

        {importJob && !previewState && (
          <>
            <h3 className="settings-subtitle" tabIndex={-1} ref={importHeading}>
              {text.importJobTitle}
            </h3>
            <ImportJobCard
              job={importJob}
              preview={importJob.preview ?? importPreview}
              offline={offline}
              busy={importBusy}
              onResume={() => void resumeImport()}
              onCancel={() => setCancelOpen(true)}
              onReset={resetImport}
            />
            {importError && (
              <p className="error" role="alert">
                {importError}
              </p>
            )}
          </>
        )}
      </section>

      {confirmOpen && previewState && (
        <Dialog
          close={() => {
            if (!confirmBusy) setConfirmOpen(false);
          }}
          size="md"
          mobile="sheet"
          title={text.confirmTitle}
        >
          <form className="data-archive-confirm" onSubmit={submitConfirmForm}>
            {replaced.length > 0 && (
              <div className="data-archive-warning" role="note">
                <p>{text.replaceWarning}</p>
                <p>{formatMessage(text.replacePortfolios, { names: replaced.map((p) => p.name).join(', ') })}</p>
              </div>
            )}
            {hasPassword ? (
              <label>
                {ru.password}
                <input name="password" type="password" required autoComplete="current-password" />
              </label>
            ) : (
              <p>{text.confirmTelegram}</p>
            )}
            <label>
              {ru.factor}
              <input name="code" autoComplete="one-time-code" />
              <small>{ru.optionalFactor}</small>
            </label>
            {confirmError && (
              <p className="error" role="alert">
                {confirmError}
              </p>
            )}
            <div className="settings-dialog-actions">
              <button
                type="button"
                className="secondary"
                disabled={confirmBusy}
                onClick={() => setConfirmOpen(false)}
              >
                {ru.cancel}
              </button>
              <Button variant="primary" type="submit" loading={confirmBusy}>
                {confirmBusy ? ru.wait : ru.confirm}
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {cancelOpen && importJob && (
        <Dialog
          close={() => {
            if (!importBusy) setCancelOpen(false);
          }}
          size="sm"
          mobile="sheet"
          title={text.cancelTitle}
        >
          <p>{text.cancelWarning}</p>
          <div className="settings-dialog-actions">
            <button type="button" className="secondary" disabled={importBusy} onClick={() => setCancelOpen(false)}>
              {text.cancelKeep}
            </button>
            <Button variant="danger" loading={importBusy} onClick={() => void cancelImport()}>
              {text.importCancel}
            </Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
