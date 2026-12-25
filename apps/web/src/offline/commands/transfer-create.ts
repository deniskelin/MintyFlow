import { feeAmount, kopeks, type ReadOperation } from '@mintyflow/core';
import { ru } from '../../ru';
import { commandLabel, formatCommandDate } from '../labels';
import { localPayment, nextPosition } from '../optimistic';
import {
  accountExists,
  allowedPortfolio,
  findPortfolioByAccount,
  formatAmount,
  isUuid,
  offlineToday,
  stringValue,
  validateAmount,
  validateDate,
} from '../shared';
import { defineOfflineCommand } from './types';

function transferCreateLabel(body: Record<string, unknown>) {
  return commandLabel(body, () =>
    ['Перевод', formatAmount(body.amount), formatCommandDate(body)].filter(Boolean).join(' · '),
  );
}

export const transferCreateCommand = defineOfflineCommand<'transfer.create'>({
  kind: 'transfer.create',
  action: 'transfer-create',
  parse({ snapshot, newId }, request) {
    const body = { ...request.input };
    const from = stringValue(body.from);
    const to = stringValue(body.to);
    validateDate(body.date);
    validateAmount(body.amount);
    if (!isUuid(from) || !isUuid(to) || from === to) throw new Error(ru.offlineQueueInvalid);
    const fromPortfolio = findPortfolioByAccount(snapshot, from);
    const toPortfolio = findPortfolioByAccount(snapshot, to);
    if (!fromPortfolio || !toPortfolio) throw new Error(ru.offlineQueueInvalid);
    allowedPortfolio(snapshot, fromPortfolio.id);
    allowedPortfolio(snapshot, toPortfolio.id);
    if (!accountExists(fromPortfolio, from) || !accountExists(toPortfolio, to))
      throw new Error(ru.offlineQueueInvalid);
    const rawGroup = stringValue(body.group);
    const group = isUuid(rawGroup) ? rawGroup : newId();
    body.group = group;
    return {
      portfolioId: fromPortfolio.id,
      body,
      targetIds: [],
      targetGroup: group,
      summary: transferCreateLabel(body),
      dependsOn: [],
      result: { group },
    };
  },
  optimistic({ snapshot, command }) {
    const body = command.body;
    const date = stringValue(body.date, offlineToday());
    const amount = stringValue(body.amount, '0');
    const group = stringValue(body.group, command.id);
    if (snapshot.portfolios.some((item) => item.operations.some((op) => op.group === group))) return;
    const from = stringValue(body.from);
    const to = stringValue(body.to);
    const feeBase = stringValue(body.fee, '0');
    const rate = stringValue(body.rate, '0');
    const interest = stringValue(body.interest, '0');
    let fee: string;
    try {
      fee = String(feeAmount(kopeks(BigInt(amount)), kopeks(BigInt(feeBase)), kopeks(BigInt(rate))));
    } catch {
      fee = feeBase;
    }
    const closed = body.done === true;
    const legs: { kind: ReadOperation['kind']; accountId: string; amount: string }[] = [
      { kind: 'TRANSFER_OUT', accountId: from, amount },
      { kind: 'TRANSFER_IN', accountId: to, amount },
    ];
    if (fee !== '0') legs.push({ kind: 'FEE', accountId: stringValue(body.feeAccount) || from, amount: fee });
    if (interest !== '0') legs.push({ kind: 'INTEREST', accountId: from, amount: interest });
    for (const [index, leg] of legs.entries()) {
      const target = findPortfolioByAccount(snapshot, leg.accountId);
      if (!target) continue;
      const id = `${command.id}-${index}`;
      target.operations.push({
        id,
        portfolioId: target.id,
        kind: leg.kind,
        name: '',
        comment: '',
        categoryId: null,
        accountId: leg.accountId,
        planned: date,
        due: date,
        amount: leg.amount,
        position: nextPosition(target.operations),
        revision: 0,
        closed,
        cancelled: false,
        group,
        transfer: stringValue(body.transfer),
        creditTransfer: !!body.creditTransfer,
        tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : [],
        payments: closed ? [localPayment(id, leg.accountId, date, leg.amount, 1)] : [],
        splits: [],
      });
    }
  },
  label: transferCreateLabel,
  stillPermitted(command, snapshot, available) {
    return (
      command.body.transfer !== 'LOAN_PAYMENT' ||
      available.has(findPortfolioByAccount(snapshot, stringValue(command.body.to))?.id ?? '')
    );
  },
});
