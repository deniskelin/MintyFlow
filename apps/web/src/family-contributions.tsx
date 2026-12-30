import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { FamilyContributionMonth, FamilyContributionRow, FamilyLink, Portfolio } from './contracts';
import { kopecks, rubles } from './finance';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { MonthPicker } from './date-picker';
import { ru } from './ru';
import { accountsRu } from './accounts-ru';
import { SectionHeader, portfolioSections } from './account-shared';
import { Icon } from './ui';
import { today } from './timezone';
import './family-contributions.css';

const text = accountsRu.familyContributions;

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message === ru.offlineUnavailable) return text.offline;
  if (error instanceof TypeError) return ru.connectionError;
  return error instanceof Error && error.message ? error.message : fallback;
}

function dayLabel(date: string | null) {
  if (!date) return text.noValue;
  return new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function rowKey(row: FamilyContributionRow) {
  return row.participantId ?? '__deleted__';
}

function roleLabel(row: FamilyContributionRow) {
  return row.active && row.role ? ru.roles[row.role] : text.former;
}

type PledgeDraft = {
  id?: string | undefined;
  participantId: string;
  promised: string;
  dueDate: string;
};

type LinkDraft = {
  pledgeId: string;
  participantId: string | null;
  beneficiaryId: string;
  operationId: string;
};

function linkSummary(link: FamilyLink) {
  const name = link.name ? ' · ' + link.name : '';
  return `${text.operationKinds[link.kind]}${name} · ${dayLabel(link.date)}`;
}

export function FamilyContributions({
  item,
  open = true,
  onToggle,
}: {
  item: Portfolio;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
}) {
  const section = portfolioSections.family;
  const writable = item.role !== 'VIEWER' && !item.archived;
  const [month, setMonth] = useState(today().slice(0, 7));
  const [data, setData] = useState<FamilyContributionMonth>();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pledgeDraft, setPledgeDraft] = useState<PledgeDraft>();
  const [linkDraft, setLinkDraft] = useState<LinkDraft>();
  const returnFocus = useRef<HTMLElement | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const load = useCallback(
    async (targetMonth: string) => {
      setLoading(true);
      setError('');
      try {
        const result = await portfolioClient.listFamilyContributions(item.id, targetMonth);
        setData(result);
      } catch (e) {
        setError(errorMessage(e, text.loadFailed));
      } finally {
        setLoading(false);
      }
    },
    [item.id],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setNotice('');
    setPledgeDraft(undefined);
    setLinkDraft(undefined);
    portfolioClient
      .listFamilyContributions(item.id, month)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e, text.loadFailed));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [item.id, month]);

  useEffect(() => {
    if (!pledgeDraft && !linkDraft) return;
    requestAnimationFrame(() => {
      formRef.current?.querySelector<HTMLElement>('select, input, button')?.focus({ preventScroll: true });
    });
  }, [pledgeDraft?.id, linkDraft?.pledgeId, Boolean(pledgeDraft), Boolean(linkDraft)]);

  function rememberFocus() {
    if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
  }
  function restoreFocus(fallbackId: string) {
    const target = returnFocus.current;
    returnFocus.current = null;
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus();
      else document.getElementById(fallbackId)?.focus({ preventScroll: true });
    });
  }

  function openNewPledge() {
    rememberFocus();
    const first = data?.rows.find((row) => row.active && row.participantId);
    setPledgeDraft({
      participantId: first?.participantId ?? '',
      promised: '',
      dueDate: '',
    });
    setLinkDraft(undefined);
    setError('');
    setNotice('');
  }

  function openEditPledge(row: FamilyContributionRow) {
    if (!row.participantId) return;
    rememberFocus();
    setPledgeDraft({
      ...(row.pledgeId ? { id: row.pledgeId } : {}),
      participantId: row.participantId,
      promised: row.promised === '0' ? '' : rubles(row.promised, false),
      dueDate: row.dueDate ?? '',
    });
    setLinkDraft(undefined);
    setError('');
    setNotice('');
  }

  function openLink(row: FamilyContributionRow) {
    if (!row.pledgeId || !data) return;
    rememberFocus();
    const candidates = data.candidates.filter((candidate) => !candidate.linked);
    const beneficiaries = data.rows.filter((itemRow) => itemRow.participantId);
    setLinkDraft({
      pledgeId: row.pledgeId,
      participantId: row.participantId,
      beneficiaryId: row.participantId ?? beneficiaries[0]?.participantId ?? '',
      operationId: candidates[0]?.operationId ?? '',
    });
    setPledgeDraft(undefined);
    setError('');
    setNotice('');
  }

  async function savePledge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pledgeDraft) return;
    if (!pledgeDraft.participantId) {
      setError(text.invalidParticipant);
      return;
    }
    let promisedAmount: string;
    try {
      promisedAmount = pledgeDraft.promised.trim() === '' ? '0' : kopecks(pledgeDraft.promised, false);
    } catch {
      setError(text.invalidAmount);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await portfolioClient.saveFamilyPledge(item.id, {
        ...(pledgeDraft.id ? { id: pledgeDraft.id } : {}),
        month,
        participantId: pledgeDraft.participantId,
        promisedAmount,
        dueDate: pledgeDraft.dueDate || null,
      });
      setPledgeDraft(undefined);
      setNotice(text.pledgeSaved);
      restoreFocus('family-add');
      await load(month);
    } catch (e) {
      setError(errorMessage(e, text.saveFailed));
    } finally {
      setBusy(false);
    }
  }

  async function removePledge(row: FamilyContributionRow) {
    if (!row.pledgeId) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await portfolioClient.removeFamilyPledge(item.id, row.pledgeId);
      if (linkDraft?.pledgeId === row.pledgeId) setLinkDraft(undefined);
      if (pledgeDraft?.id === row.pledgeId) setPledgeDraft(undefined);
      setNotice(text.pledgeRemoved);
      await load(month);
    } catch (e) {
      setError(errorMessage(e, text.removeFailed));
    } finally {
      setBusy(false);
    }
  }

  async function saveLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!linkDraft) return;
    if (!linkDraft.operationId || !linkDraft.beneficiaryId) {
      setError(text.noCandidates);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await portfolioClient.saveFamilyLink(item.id, {
        pledgeId: linkDraft.pledgeId,
        operationId: linkDraft.operationId,
        beneficiaryId: linkDraft.beneficiaryId,
      });
      setLinkDraft(undefined);
      setNotice(text.linkSaved);
      restoreFocus('family-links');
      await load(month);
    } catch (e) {
      setError(errorMessage(e, text.linkFailed));
    } finally {
      setBusy(false);
    }
  }

  async function unlink(link: FamilyLink) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await portfolioClient.removeFamilyLink(item.id, link.id);
      setNotice(text.linkRemoved);
      await load(month);
    } catch (e) {
      setError(errorMessage(e, text.unlinkFailed));
    } finally {
      setBusy(false);
    }
  }

  const rows = data?.rows ?? [];
  const candidates = data?.candidates.filter((candidate) => !candidate.linked) ?? [];
  const participantOptions = rows.filter((row) => row.participantId);
  const pledgeRows = rows.filter((row) => row.pledgeId);
  const activeOptions = participantOptions.filter(
    (row) => row.active || row.participantId === pledgeDraft?.participantId || row.pledgeId,
  );

  return (
    <section className="sheet family" id={section} aria-labelledby={section + '-heading'}>
      <SectionHeader id={section} title={text.title} open={open} onToggle={onToggle} />
      <div id={section + '-content'} className="portfolio-section-body" hidden={!open}>
        <p>{text.hint}</p>
        <div className="family-toolbar">
          <label>
            {text.month}
            <MonthPicker
              value={month}
              onChange={(next) => {
                if (/^\d{4}-\d{2}$/.test(next)) setMonth(next);
              }}
              ariaLabel={text.month}
            />
          </label>
          {writable && (
            <button id="family-add" className="secondary family-add" type="button" onClick={openNewPledge}>
              {text.addPledge}
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="family-notice">
            {notice}
          </p>
        )}
        {!data && loading && <p role="status">{text.loading}</p>}
        {data && (
          <>
            <div className="family-summary">
              <p className="family-deadline">
                <strong>{text.deadline}:</strong> {data.deadline ? dayLabel(data.deadline) : text.noDeadline}
              </p>
              <h3>{text.totalsTitle}</h3>
              <dl className="family-totals">
                <div>
                  <dt>{text.totals.promised}</dt>
                  <dd>{rubles(data.totals.promised)}</dd>
                </div>
                <div>
                  <dt>{text.totals.contributed}</dt>
                  <dd>{rubles(data.totals.contributed)}</dd>
                </div>
                <div>
                  <dt>{text.totals.remaining}</dt>
                  <dd>{rubles(data.totals.remaining)}</dd>
                </div>
                <div>
                  <dt>{text.totals.excess}</dt>
                  <dd>{rubles(data.totals.excess)}</dd>
                </div>
                <div>
                  <dt>{text.totals.difference}</dt>
                  <dd>{rubles(data.totals.difference)}</dd>
                </div>
                <div>
                  <dt>{text.totals.planned}</dt>
                  <dd>{rubles(data.totals.planned)}</dd>
                </div>
                <div>
                  <dt>{text.totals.unplanned}</dt>
                  <dd>{rubles(data.totals.unplanned)}</dd>
                </div>
              </dl>
              <p className="family-note">{text.noNettings}</p>
            </div>

            {rows.length === 0 ? (
              <p>{text.empty}</p>
            ) : (
              <div className="family-table-wrap">
                <table className="family-table">
                  <caption>
                    {text.tableCaption} · {month}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{text.columns.participant}</th>
                      <th scope="col">{text.columns.promised}</th>
                      <th scope="col">{text.columns.contributed}</th>
                      <th scope="col">{text.columns.remaining}</th>
                      <th scope="col">{text.columns.excess}</th>
                      <th scope="col">{text.columns.planned}</th>
                      <th scope="col">{text.columns.unplanned}</th>
                      <th scope="col">{text.columns.deadline}</th>
                      {writable && <th scope="col">{text.columns.actions}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={rowKey(row)}>
                        <th scope="row" data-label={text.columns.participant}>
                          <strong>{row.label}</strong>
                          <small>{roleLabel(row)}</small>
                        </th>
                        <td data-label={text.columns.promised}>{rubles(row.promised)}</td>
                        <td data-label={text.columns.contributed}>{rubles(row.contributed)}</td>
                        <td data-label={text.columns.remaining}>{rubles(row.remaining)}</td>
                        <td data-label={text.columns.excess}>
                          {row.excess === '0' ? text.noValue : rubles(row.excess)}
                        </td>
                        <td data-label={text.columns.planned}>
                          {row.planned === '0' ? text.noValue : rubles(row.planned)}
                        </td>
                        <td data-label={text.columns.unplanned}>
                          {row.unplanned === '0' ? text.noValue : rubles(row.unplanned)}
                        </td>
                        <td data-label={text.columns.deadline}>
                          {row.dueDate ? dayLabel(row.dueDate) : text.noValue}
                        </td>
                        {writable && (
                          <td className="family-row-actions" data-label={text.columns.actions}>
                            {row.pledgeId && row.participantId && (
                              <button
                                className="plain"
                                type="button"
                                disabled={busy}
                                aria-label={text.editPledge + ': ' + row.label}
                                onClick={() => openEditPledge(row)}
                              >
                                {text.editPledge}
                              </button>
                            )}
                            {row.pledgeId && (
                              <button
                                className="plain icon-button"
                                type="button"
                                disabled={busy}
                                aria-label={text.removePledge + ': ' + row.label}
                                title={text.removePledge}
                                onClick={() => void removePledge(row)}
                              >
                                <Icon name="close" size={18} />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">{text.columns.participant}</th>
                      <td data-label={text.totals.promised}>{rubles(data.totals.promised)}</td>
                      <td data-label={text.totals.contributed}>{rubles(data.totals.contributed)}</td>
                      <td data-label={text.totals.remaining}>{rubles(data.totals.remaining)}</td>
                      <td data-label={text.totals.excess}>{rubles(data.totals.excess)}</td>
                      <td data-label={text.totals.planned}>{rubles(data.totals.planned)}</td>
                      <td data-label={text.totals.unplanned}>{rubles(data.totals.unplanned)}</td>
                      <td data-label={text.columns.deadline}>
                        {data.deadline ? dayLabel(data.deadline) : text.noValue}
                      </td>
                      {writable && <td data-label={text.columns.actions} />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {writable && pledgeDraft && (
              <form
                ref={formRef}
                className="family-form family-pledge-form"
                aria-label={pledgeDraft.id ? text.editPledgeTitle : text.pledgeFormTitle}
                onSubmit={(event) => void savePledge(event)}
              >
                <div className="family-form-head">
                  <h3>{pledgeDraft.id ? text.editPledgeTitle : text.pledgeFormTitle}</h3>
                  <button
                    className="plain"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPledgeDraft(undefined);
                      setError('');
                      restoreFocus('family-add');
                    }}
                  >
                    {ru.cancel}
                  </button>
                </div>
                <label>
                  {text.participant}
                  <select
                    value={pledgeDraft.participantId}
                    required
                    onChange={(event) =>
                      setPledgeDraft((current) =>
                        current ? { ...current, participantId: event.target.value } : current,
                      )
                    }
                  >
                    <option value="">{text.selectParticipant}</option>
                    {activeOptions.map((row) => (
                      <option key={rowKey(row)} value={row.participantId!}>
                        {row.label}
                        {!row.active ? ' · ' + text.former : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {text.promised}
                  <MoneyInput
                    value={pledgeDraft.promised}
                    onValueChange={(value) =>
                      setPledgeDraft((current) => (current ? { ...current, promised: value } : current))
                    }
                  />
                </label>
                <label>
                  {text.dueDate}
                  <input
                    type="date"
                    value={pledgeDraft.dueDate}
                    onChange={(event) =>
                      setPledgeDraft((current) => (current ? { ...current, dueDate: event.target.value } : current))
                    }
                  />
                </label>
                <small>{text.promisedHint}</small>
                <div className="family-form-actions">
                  <button type="submit" disabled={busy}>
                    {text.savePledge}
                  </button>
                </div>
              </form>
            )}

            {pledgeRows.length > 0 && (
              <section className="family-links" id="family-links" aria-label={text.linksTitle} tabIndex={-1}>
                <h3>{text.linksTitle}</h3>
                {pledgeRows.map((row) => (
                  <article className="family-link-card" key={rowKey(row)}>
                    <header>
                      <strong>{row.label}</strong>
                      {writable && row.pledgeId && (
                        <button
                          className="plain"
                          type="button"
                          disabled={busy}
                          aria-expanded={linkDraft?.pledgeId === row.pledgeId}
                          aria-label={text.linkOperation + ': ' + row.label}
                          onClick={() => openLink(row)}
                        >
                          {text.linkOperation}
                        </button>
                      )}
                    </header>
                    {row.links.length === 0 ? (
                      <small>{text.noLinks}</small>
                    ) : (
                      <ul className="family-link-list">
                        {row.links.map((link) => (
                          <li key={link.id}>
                            <span>
                              <strong>{linkSummary(link)}</strong>
                              <small>
                                {text.actualLabel}: {rubles(link.contributed)} · {text.plannedLabel}:{' '}
                                {rubles(link.planned)}
                              </small>
                              {link.actualDates.length > 0 && (
                                <small>
                                  {text.actualDates}:{' '}
                                  {link.actualDates
                                    .map((payment) => dayLabel(payment.date) + ' — ' + rubles(payment.amount))
                                    .join('; ')}
                                </small>
                              )}
                            </span>
                            {writable && (
                              <button
                                className="plain"
                                type="button"
                                disabled={busy}
                                aria-label={text.unlink + ': ' + linkSummary(link)}
                                onClick={() => void unlink(link)}
                              >
                                {text.unlink}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {writable && linkDraft?.pledgeId === row.pledgeId && (
                      <form
                        ref={formRef}
                        className="family-form family-link-form"
                        aria-label={text.linkTitle + ': ' + row.label}
                        onSubmit={(event) => void saveLink(event)}
                      >
                        <div className="family-form-head">
                          <h3>{text.linkTitle}</h3>
                          <button
                            className="plain"
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setLinkDraft(undefined);
                              setError('');
                              restoreFocus('family-links');
                            }}
                          >
                            {ru.cancel}
                          </button>
                        </div>
                        {candidates.length === 0 ? (
                          <p>{text.noCandidates}</p>
                        ) : (
                          <label>
                            {text.operation}
                            <select
                              value={linkDraft.operationId}
                              required
                              onChange={(event) =>
                                setLinkDraft((current) =>
                                  current ? { ...current, operationId: event.target.value } : current,
                                )
                              }
                            >
                              <option value="">{text.selectOperation}</option>
                              {candidates.map((candidate) => (
                                <option key={candidate.operationId} value={candidate.operationId}>
                                  {candidate.planned} · {text.operationKinds[candidate.kind]} ·{' '}
                                  {rubles(candidate.contributed)} / {rubles(candidate.plannedOutstanding)}
                                  {candidate.name ? ' · ' + candidate.name : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {participantOptions.length > 0 && (
                          <label>
                            {text.beneficiary}
                            <select
                              value={linkDraft.beneficiaryId}
                              required
                              onChange={(event) =>
                                setLinkDraft((current) =>
                                  current ? { ...current, beneficiaryId: event.target.value } : current,
                                )
                              }
                            >
                              <option value="">{text.selectParticipant}</option>
                              {participantOptions.map((option) => (
                                <option key={rowKey(option)} value={option.participantId!}>
                                  {option.label}
                                  {!option.active ? ' · ' + text.former : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <small>{text.beneficiaryHint}</small>
                        <div className="family-form-actions">
                          <button type="submit" disabled={busy || candidates.length === 0}>
                            {text.saveLink}
                          </button>
                        </div>
                      </form>
                    )}
                  </article>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </section>
  );
}
