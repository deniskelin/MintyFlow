import { useState, type FormEvent } from 'react';
import { acceptResponse, okResponse, type NotificationCommand } from './contracts';
import { FinancialAmount } from './financial-amount';
import { Dialog, kopecks } from './finance';
import { formValues } from './api';
import { MoneyInput } from './money-input';
import { portfolioClient } from './portfolio-client';
import { detail, execute, signal, snoozeOptions, type Card, type FeedProps } from './notification-feed';
import {
  request,
  getPreferences,
  patchPreferences,
  localMinute,
  pauseInstant,
  NotificationError,
} from './notification-preferences';
import { ru } from './ru';
import { settingsRu } from './settings-ru';

const t = ru.inbox;
export type Intent =
  | { kind: 'readAll'; targets: NotificationCommand['targets']; count: number }
  | { kind: 'snooze'; targets: NotificationCommand['targets']; date: string | undefined }
  | {
      kind: 'details' | 'muteType' | 'mutePortfolio' | 'confirm' | 'partialPayment' | 'accept' | 'decline';
      card: Card;
    };
export function ActionDialog({
  intent,
  timezone,
  portfolios,
  reload,
  dismiss,
  finish,
}: FeedProps & { intent: Intent; dismiss: () => void; finish: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now] = useState(() => new Date());
  const [requestId] = useState(() => crypto.randomUUID());
  const [choice, choose] = useState('');
  const { kind } = intent;
  const card = 'card' in intent ? intent.card : null;
  const portfolio = portfolios.find((p) => p.id === card?.portfolioId);
  const title =
    kind === 'readAll'
      ? t.readAll + ' (' + intent.count + ')'
      : kind === 'muteType' || kind === 'mutePortfolio' || kind === 'details'
        ? t[kind]
        : t.action[kind];
  const mute = kind === 'mutePortfolio' || kind === 'muteType';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !navigator.onLine) return;
    const fields = formValues(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      if (intent.kind === 'readAll' || intent.kind === 'snooze') {
        const until = choice || pauseInstant(fields.moment ?? '', timezone);
        if (intent.kind === 'snooze' && !(Date.parse(until) > Date.now())) {
          setError(t.future);
          return;
        }
        const base = { requestId, targets: intent.targets };
        const result = await execute(
          intent.kind === 'readAll' ? { ...base, command: 'read' } : { ...base, command: 'snooze', until },
        );
        finish(t.changed + ' ' + result.changed + ' · ' + t.skipped + ' ' + result.skipped);
        return;
      }
      if (!card || kind === 'details') return;
      const current = await detail(card.id);
      if (current.version !== card.version) throw new NotificationError(409);
      if (mute) {
        const id = kind === 'mutePortfolio' ? card.portfolioId : undefined;
        const prefs = await getPreferences(id ?? '');
        await patchPreferences({
          version: prefs.version,
          changes: [{ scope: id ? { portfolioId: id } : { type: card.type }, values: { enabled: false } }],
        });
      } else if (kind === 'accept' || kind === 'decline') {
        if (!current.invitationId || !current.actions.includes(kind)) throw new NotificationError(404);
        await request<unknown>(
          'portfolios/invitations/reply',
          kind === 'accept' ? acceptResponse : okResponse,
          'POST',
          { invitationId: current.invitationId, decision: kind },
        );
      } else if (kind === 'confirm' || kind === 'partialPayment') {
        const row = portfolio?.rows.find((r) => r.id === current.operationId);
        if (!portfolio || !row || !current.actions.includes(kind) || !current.remaining)
          throw new NotificationError(404);
        const amount = kind === 'confirm' ? current.remaining : kopecks(fields.amount ?? '');
        if (BigInt(amount) <= 0n || (kind === 'partialPayment' && BigInt(amount) >= BigInt(current.remaining))) {
          setError(ru.inbox.invalidAmount);
          return;
        }
        await portfolioClient.confirmOperation(portfolio.id, row.id, {
          amount,
          date: localMinute(new Date(), timezone).slice(0, 10),
          accountId: row.accountId,
          expectedPaid: row.paid,
          remainder: kind === 'partialPayment' ? 'KEEP' : 'FINISH',
        });
      }
      signal();
      void reload();
      finish(t.done);
    } catch (e) {
      setError(
        e instanceof NotificationError
          ? t.unavailable
          : e instanceof Error && !(e instanceof TypeError)
            ? e.message
            : ru.connectionError,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      size="sm"
      mobile="sheet"
      title={title}
      close={() => {
        if (!busy) dismiss();
      }}
    >
      <form className="inbox" onSubmit={submit}>
        {card && <p>{card.message}</p>}
        {card && <FinancialAmount card={card} />}
        {card && kind === 'details' && <p>{card.subscriptionReason}</p>}
        {mute && card && (
          <p>
            {t.mute} ·{' '}
            {kind === 'mutePortfolio'
              ? portfolio?.name
              : settingsRu.notifications.types[card.type] + ' · ' + settingsRu.notifications.global}
          </p>
        )}
        {kind === 'partialPayment' && (
          <label>
            {t.amount}
            <MoneyInput required name="amount" />
          </label>
        )}
        {kind === 'snooze' && (
          <>
            <p>{t.snoozeHint}</p>
            <label>
              {t.until}
              <select value={choice} onChange={(event) => choose(event.target.value)}>
                <option value="">{t.custom}</option>
                {snoozeOptions(now, timezone, intent.date).map(({ key, until }) => (
                  <option key={key} value={until}>
                    {t[key]}
                  </option>
                ))}
              </select>
            </label>
            {!choice && (
              <label>
                {t.custom} · {timezone}
                <input name="moment" type="datetime-local" required min={localMinute(now, timezone)} />
              </label>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="inbox-row">
          {kind !== 'details' && <button disabled={busy}>{title}</button>}
          <button type="button" className="secondary" disabled={busy} onClick={dismiss}>
            {kind === 'details' ? ru.close : ru.cancel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
