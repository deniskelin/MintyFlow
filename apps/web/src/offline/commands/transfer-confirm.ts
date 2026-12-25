import { loanPlanRu } from '../../loan-plan-ru';
import { loanSettlement } from '../../offline-loan';
import { ru } from '../../ru';
import { baseRevisionsFor, findPriorCommand } from '../dependencies';
import { commandLabel, formatCommandDate } from '../labels';
import { localPayment } from '../optimistic';
import {
  accountExists,
  allowedPortfolio,
  formatAmount,
  groupOperations,
  offlineToday,
  stringValue,
  validateAmount,
  validateDate,
} from '../shared';
import { defineOfflineCommand } from './types';

function transferConfirmLabel(body: Record<string, unknown>) {
  return commandLabel(body, () =>
    ['Подтверждение перевода', formatAmount(body.amount), formatCommandDate(body)].filter(Boolean).join(' · '),
  );
}

export const transferConfirmCommand = defineOfflineCommand<'transfer.confirm'>({
  kind: 'transfer.confirm',
  action: 'transfer-confirm',
  parse({ snapshot, base, outbox }, request) {
    const group = request.groupId;
    const body = { ...request.input };
    validateDate(body.date);
    validateAmount(body.amount);
    const rows = groupOperations(snapshot, group);
    if (!rows.length) throw new Error(ru.offlineQueueInvalid);
    for (const item of rows) allowedPortfolio(snapshot, item.portfolioId);
    const replacement = typeof body.from === 'string' ? body.from : '';
    const firstRow = rows[0];
    if (!firstRow) throw new Error(ru.offlineQueueInvalid);
    const portfolio = snapshot.portfolios.find((item) => item.id === firstRow.portfolioId);
    if (!portfolio) throw new Error(ru.offlineQueueInvalid);
    if (replacement && !accountExists(portfolio, replacement)) throw new Error(ru.offlineQueueInvalid);
    if (rows.some((r) => r.operation.transfer === 'LOAN_PAYMENT')) {
      try {
        body.loanRevision = loanSettlement(
          portfolio,
          rows.map((r) => r.operation),
          body,
        ).revision;
      } catch (error) {
        if (error instanceof RangeError) throw new Error(ru.badData, { cause: error });
        throw error;
      }
    }
    const prior = findPriorCommand(outbox, [], group);
    if (prior && body.loanRevision !== undefined && prior.status !== 'pending')
      throw new Error(ru.offlineLoanConflict);
    const baseRevisions = prior ? undefined : baseRevisionsFor(base, [], group);
    return {
      portfolioId: firstRow.portfolioId,
      body: baseRevisions && Object.keys(baseRevisions).length ? { ...body, baseRevisions } : body,
      targetIds: rows.map((item) => item.operation.id),
      targetGroup: group,
      summary: transferConfirmLabel(body),
      dependsOn: prior ? [prior.id] : [],
      result: undefined,
    };
  },
  optimistic({ snapshot, command, portfolio }) {
    const body = command.body;
    const date = stringValue(body.date, offlineToday());
    const amount = stringValue(body.amount, '0');
    const group = command.targetGroup ?? command.targetIds[0];
    const rows = snapshot.portfolios.flatMap((item) => item.operations).filter((op) => op.group === group);
    if (!rows.length) return;
    if (rows.some((r) => r.transfer === 'LOAN_PAYMENT')) {
      try {
        const { payments } = loanSettlement(portfolio, rows, body);
        for (const { row, amount, accountId, closed } of payments) {
          row.closed = closed;
          if (amount)
            row.payments = [
              ...(row.payments ?? []),
              { accountId, amount: String(amount), date, batch: command.id },
            ];
        }
      } catch {
        // До сверки оставляем серверное состояние без повторного списания.
      }
      return;
    }
    if (body.cancelRemainder === true) {
      for (const row of rows) if (!row.closed) row.cancelled = true;
      return;
    }
    const replacement = stringValue(body.from);
    for (const row of rows) {
      if (row.closed) continue;
      const accountId = row.kind === 'TRANSFER_OUT' && replacement ? replacement : (row.accountId ?? replacement);
      if (!accountId) continue;
      const paymentAmount = row.kind === 'FEE' || row.kind === 'INTEREST' ? String(row.amount) : amount;
      if (row.kind === 'TRANSFER_OUT' || row.kind === 'TRANSFER_IN') row.amount = amount;
      if (row.kind === 'TRANSFER_OUT' && replacement) row.accountId = replacement;
      row.payments = [
        ...(row.payments ?? []),
        localPayment(row.id, accountId, date, paymentAmount, (row.payments?.length ?? 0) + 1),
      ];
      row.closed = true;
    }
  },
  label: transferConfirmLabel,
  canRebase(command) {
    return command.body.loanRevision === undefined;
  },
  isConflict(command, status) {
    return status === 409 || (command.body.loanRevision !== undefined && [403, 404].includes(status));
  },
  conflictMessage(command) {
    return command.body.loanRevision !== undefined ? ru.offlineLoanConflict : ru.opConflict;
  },
  describeServerState(command, snapshot) {
    if (command.body.loanRevision === undefined || !command.targetGroup) return undefined;
    const rows = groupOperations(snapshot, command.targetGroup);
    const incoming = rows.find((r) => r.operation.kind === 'TRANSFER_IN');
    const id = incoming?.operation.accountId;
    if (!id) return ru.offlineSyncNoServerState;
    const plan = snapshot.portfolios.find((p) => p.id === incoming.portfolioId)?.loanPlans?.[id];
    const legs = rows.map((r) => r.operation).filter((o) => o.kind !== 'TRANSFER_IN');
    const paid = legs.reduce((s, l) => s + (l.payments ?? []).reduce((a, p) => a + BigInt(p.amount), 0n), 0n);
    return [
      loanPlanRu.version + (plan?.revision ?? 0),
      incoming.operation.due,
      formatAmount(legs.reduce((s, l) => s + BigInt(l.amount), 0n)),
      ru.paidAmount + ' ' + formatAmount(paid),
    ].join(' · ');
  },
});
