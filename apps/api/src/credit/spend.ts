import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { CreditSpendInput } from '@mintyflow/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import { dateOnly } from '../accounts.js';
import { balanceAt } from '../operations.js';

type Tx = Prisma.TransactionClient;
type Action = 'SPEND' | 'INCREASE' | 'NONE';
const spendOptions = ['EXPENSE', 'FEE', 'INTEREST', 'TRANSFER', 'CORRECTION'] as const;
const increaseOptions = ['REFUND', 'CORRECTION'] as const;

export async function spendCredit(tx: Tx, portfolioId: string, id: string, body: CreditSpendInput, userId: string) {
  const account = await tx.account.findFirst({
    where: { id, archivedOn: null, type: { portfolioId, base: 'CREDIT' } },
  });
  if (!account) throw new NotFoundException();
  const date = dateOnly(body.date);
  if (date < account.opening) throw new BadRequestException();
  const expected = account.limit + (await balanceAt(tx, account, date));
  const actual = BigInt(body.available);
  const difference = actual - expected;
  const action: Action = difference < 0n ? 'SPEND' : difference > 0n ? 'INCREASE' : 'NONE';
  const options: string[] =
    action === 'SPEND' ? [...spendOptions] : action === 'INCREASE' ? [...increaseOptions] : [];
  const preview = {
    date,
    expected: String(expected),
    actual: String(actual),
    difference: String(difference),
    action,
    options,
  };
  if (body.confirm !== true) return preview;
  if (action === 'NONE') throw new BadRequestException();
  if (body.expected == null || body.expected !== String(expected)) throw new ConflictException();
  const chosen = body.kind ?? (action === 'SPEND' ? 'EXPENSE' : 'CORRECTION');
  if (!options.includes(chosen)) throw new BadRequestException();
  const amount = difference < 0n ? -difference : difference;
  const categoryId = body.categoryId || null;
  if (categoryId && chosen === 'EXPENSE') {
    const category = await tx.category.findFirst({
      where: { id: categoryId, portfolioId, archived: false },
    });
    if (!category) throw new NotFoundException();
  }
  const sourceId = body.sourceId || null;
  if (chosen === 'REFUND' && sourceId) {
    const source = await tx.operation.findFirst({
      where: { id: sourceId, portfolioId, accountId: id, kind: 'EXPENSE', purgeAt: null },
      select: { id: true },
    });
    if (!source) throw new BadRequestException();
  }
  const comment = 'Сверка трат по остатку';
  async function simple(kind: Prisma.OperationCreateInput['kind'], name: string) {
    const row = await tx.operation.create({
      data: {
        portfolioId,
        authorId: userId,
        kind,
        accountId: id,
        amount,
        planned: date,
        due: date,
        closed: true,
        name: body.name?.trim() || name,
        comment,
        categoryId: chosen === 'EXPENSE' ? categoryId : null,
        sourceId: chosen === 'REFUND' ? sourceId : null,
        payments: { create: { authorId: userId, accountId: id, amount, date } },
      },
      select: { id: true },
    });
    return row.id;
  }
  let createdId: string;
  if (chosen === 'TRANSFER') {
    const destinationId = body.destination || '';
    if (!destinationId || destinationId === id) throw new BadRequestException();
    const destination = await tx.account.findFirst({
      where: {
        id: destinationId,
        archivedOn: null,
        opening: { lte: date },
        type: {
          portfolioId,
          base: { notIn: ['CREDIT', 'LOAN', 'BROKERAGE', 'RECEIVABLE'] },
        },
      },
    });
    if (!destination) throw new BadRequestException();
    const group = randomUUID();
    const base = {
      portfolioId,
      group,
      authorId: userId,
      transfer: 'WITHDRAW',
      creditTransfer: body.creditTransfer !== false,
      planned: date,
      due: date,
      amount,
      closed: true,
      name: body.name?.trim() || 'Перевод по сверке',
      comment,
    };
    const out = await tx.operation.create({
      data: {
        ...base,
        accountId: id,
        kind: 'TRANSFER_OUT',
        payments: { create: { authorId: userId, accountId: id, amount, date } },
      },
      select: { id: true, position: true },
    });
    await tx.operation.create({
      data: {
        ...base,
        accountId: destination.id,
        kind: 'TRANSFER_IN',
        position: out.position,
        payments: { create: { authorId: userId, accountId: destination.id, amount, date } },
      },
    });
    createdId = out.id;
  } else if (chosen === 'EXPENSE') {
    createdId = await simple('EXPENSE', 'Покупки');
  } else if (chosen === 'FEE') {
    createdId = await simple('FEE', 'Комиссия по сверке');
  } else if (chosen === 'INTEREST') {
    createdId = await simple('INTEREST', 'Проценты по сверке');
  } else if (chosen === 'REFUND') {
    createdId = await simple('REFUND', 'Возврат по сверке');
  } else {
    createdId = await simple(action === 'SPEND' ? 'ADJUST_DOWN' : 'ADJUST_UP', 'Корректировка остатка');
  }
  return { ...preview, id: createdId };
}
