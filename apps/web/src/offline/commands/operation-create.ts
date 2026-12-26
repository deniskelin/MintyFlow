import { ru } from '../../ru';
import { commandLabel, formatCommandDate } from '../labels';
import { localPayment, localSplit, nextPosition } from '../optimistic';
import {
  accountExists,
  allowedPortfolio,
  formatAmount,
  isUuid,
  offlineToday,
  stringValue,
  validateAmount,
  validateDate,
} from '../shared';
import { defineOfflineCommand } from './types';

function createLabel(body: Record<string, unknown>) {
  return commandLabel(body, () => {
    const kind = body.kind === 'INCOME' ? 'Доход' : 'Расход';
    const name = typeof body.name === 'string' && body.name.trim() ? '«' + body.name.trim() + '»' : '';
    return [kind, name, formatAmount(body.amount), formatCommandDate(body)].filter(Boolean).join(' · ');
  });
}

export const operationCreateCommand = defineOfflineCommand<'operation.create'>({
  kind: 'operation.create',
  action: 'create',
  parse({ snapshot, newId }, request) {
    const body = { ...request.input };
    const portfolioId = request.portfolioId;
    const portfolio = allowedPortfolio(snapshot, portfolioId);
    const rawId = stringValue(body.id);
    const id = isUuid(rawId) ? rawId : newId();
    body.id = id;
    validateDate(body.date);
    validateAmount(body.amount);
    if (body.kind !== 'INCOME' && body.kind !== 'EXPENSE') throw new Error(ru.offlineQueueInvalid);
    const accountId = typeof body.accountId === 'string' ? body.accountId : '';
    if (accountId && !accountExists(portfolio, accountId)) throw new Error(ru.offlineQueueInvalid);
    if (body.done === true && !accountId) throw new Error(ru.offlineQueueInvalid);
    if (
      typeof body.categoryId === 'string' &&
      body.categoryId &&
      !portfolio.categories.some((c) => c.id === body.categoryId && !c.archived)
    )
      throw new Error(ru.offlineQueueInvalid);
    return {
      portfolioId,
      body,
      targetIds: [id],
      summary: createLabel(body),
      dependsOn: [],
      result: { id },
    };
  },
  optimistic({ command, portfolio }) {
    const body = command.body;
    const operations = portfolio.operations;
    const date = stringValue(body.date, offlineToday());
    const amount = stringValue(body.amount, '0');
    const id = stringValue(body.id, command.id);
    if (operations.some((item) => item.id === id)) return;
    const kind = stringValue(body.kind) === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const closed = body.done === true;
    const accountId = stringValue(body.accountId) || null;
    const categoryId = stringValue(body.categoryId) || null;
    const splits = localSplit(body.splits);
    const payerId =
      kind === 'EXPENSE' && !closed && typeof body.payerId === 'string' && body.payerId ? body.payerId : null;
    operations.push({
      id,
      portfolioId: portfolio.id,
      kind,
      name: stringValue(body.name) || (kind === 'INCOME' ? 'Доход' : 'Расход'),
      comment: stringValue(body.comment),
      categoryId,
      accountId,
      planned: date,
      due: date,
      amount,
      position: nextPosition(operations),
      revision: 0,
      closed,
      cancelled: false,
      payerId,
      tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      payments: closed && accountId ? [localPayment(id, accountId, date, amount, 1)] : [],
      splits,
    });
  },
  label: createLabel,
  applyEdit(body, patch) {
    const next = { ...body };
    if (patch.amount !== undefined) next.amount = patch.amount;
    if (patch.name !== undefined) next.name = patch.name;
    if (patch.comment !== undefined) next.comment = patch.comment;
    if (patch.date !== undefined) next.date = patch.date;
    return next;
  },
});
