import { randomUUID } from 'node:crypto';
import {
  obligations,
  creditAlerts,
  signed,
  type CreditEvent,
  kopeks,
  plusDays,
  toDateOnly,
  sub,
  neg,
  ZERO,
  type DateOnly,
  type Kopeks,
} from '@mintyflow/core';
import { today } from '../schedule.js';
import { deferredWrites, type DeferredWrites } from '../writes.js';
import { progressOf } from '../core-adapters.js';
import { balanceAt } from '../operations.js';
import type { Account, Prisma } from '../generated/prisma/client.js';
import type { Policy } from './policy.js';
import { CreditPolicyStore, StatementStore, type StoredStatement } from '../storage/credit.js';

type Tx = Prisma.TransactionClient;
const include = { payments: true };
type Row = Prisma.OperationGetPayload<{ include: typeof include }>;
function eventsFor(account: Account, t: Policy, rows: Row[], snapshot: StoredStatement | undefined) {
  const events: CreditEvent[] = [];
  for (const o of rows) {
    const kind =
      signed(o.kind, kopeks(1n)) > ZERO
        ? 'REPAY'
        : o.kind === 'TRANSFER_OUT'
          ? o.creditTransfer
            ? 'TRANSFER'
            : 'WITHDRAW'
          : o.kind === 'FEE'
            ? 'FEE'
            : 'PURCHASE';
    const target = t.targets[o.group ?? ''];
    for (const p of o.payments)
      if (
        p.accountId === account.id &&
        p.date >= t.start &&
        (!snapshot || p.date > snapshot.date || p.createdAt.toISOString() > snapshot.at)
      )
        events.push({
          date: toDateOnly(p.date),
          amount: kopeks(p.amount),
          kind,
          planned: false,
          ...(target ? { target } : {}),
        });
    const { outstanding } = progressOf(o);
    const derivedRepayment = o.creditKey?.startsWith(account.id + '/');
    if (
      !derivedRepayment &&
      outstanding &&
      o.accountId === account.id &&
      o.due >= t.start &&
      (!snapshot || o.due >= snapshot.date)
    )
      events.push({
        date: toDateOnly(o.due),
        amount: outstanding,
        kind,
        planned: true,
        ...(target ? { target } : {}),
      });
  }
  return events;
}
function schedulePaymentWrites(
  writes: DeferredWrites,
  portfolioId: string,
  account: Account,
  t: Policy,
  rows: Row[],
  due: DateOnly,
  value: Kopeks,
  paymentDate: DateOnly,
) {
  const creditKey = account.id + '/' + due;
  const linked = rows.find((o) => o.creditKey === creditKey && o.kind === 'TRANSFER_IN' && !o.closed);
  if (linked) {
    if (linked.cancelled || linked.purgeAt) return;
    const total = value + progressOf(linked).paid;
    const group = linked.group!;
    if (value && linked.planned !== paymentDate && linked.due === linked.planned)
      writes.add(async (tx) => {
        await tx.operation.updateMany({ where: { group }, data: { planned: paymentDate, due: paymentDate } });
      });
    if (!value) {
      if (!linked.suspended)
        writes.add(async (tx) => {
          await tx.operation.updateMany({
            where: { group },
            data: linked.payments.length ? { closed: true } : { suspended: true },
          });
        });
    } else {
      if (linked.amount !== total || linked.suspended)
        writes.add(async (tx) => {
          await tx.operation.updateMany({ where: { group }, data: { amount: total, suspended: false } });
        });
      if (rows.some((o) => o.group === group && o.kind === 'TRANSFER_OUT' && o.accountId !== t.source))
        writes.add(async (tx) => {
          await tx.operation.updateMany({ where: { group, kind: 'TRANSFER_OUT' }, data: { accountId: t.source } });
        });
    }
    return;
  }
  if (!value || !t.source || rows.some((o) => o.creditKey === creditKey)) return;
  const source = t.source;
  const data = {
    creditKey,
    portfolioId,
    authorId: t.authorId,
    transfer: 'REPAY',
    planned: paymentDate,
    due: paymentDate,
    amount: value,
    group: randomUUID(),
    name: '',
    comment: '',
  };
  writes.add(async (tx) => {
    const { position } = await tx.operation.create({
      data: { ...data, accountId: source, kind: 'TRANSFER_OUT' },
      select: { position: true },
    });
    await tx.operation.create({ data: { ...data, position, accountId: account.id, kind: 'TRANSFER_IN' } });
  });
}
export async function creditContext(tx: Tx, portfolioId: string, account: Account, now = today()) {
  const t = CreditPolicyStore.decode(account.credit);
  const snapshot = StatementStore.latest(StatementStore.decode(account.statements));
  const rows = await tx.operation.findMany({
    where: {
      portfolioId,
      OR: [
        { accountId: account.id, purgeAt: null, suspended: false },
        { payments: { some: { accountId: account.id } }, purgeAt: null },
        { creditKey: { startsWith: account.id + '/' } },
      ],
    },
    include,
    orderBy: { position: 'asc' },
  });
  const events = eventsFor(
    account,
    t,
    rows.filter((o) => !o.purgeAt && !o.suspended),
    snapshot,
  );
  const opening = kopeks(
    rows.reduce(
      (sum, o) =>
        sum +
        o.payments
          .filter((p) => !o.purgeAt && p.accountId === account.id && p.date < t.start)
          .reduce((a, p) => a + signed(o.kind, kopeks(p.amount)), 0n),
      account.balance,
    ),
  );
  const bills = obligations(t, snapshot ? ZERO : neg(opening), events, !!snapshot);
  const balance = await balanceAt(tx, account, now);
  const active = bills.find((b) => b.amount > b.paid);
  const minimum = active && active.minimum > active.paid ? sub(active.minimum, active.paid) : ZERO;
  const alerts = creditAlerts(
    bills,
    toDateOnly(now),
    minimum ? t.paymentDue || active!.due : '',
    t.reminders,
    t.graceDays,
  );
  const costs = rows
    .filter((o) => !o.purgeAt && (o.kind === 'FEE' || o.kind === 'INTEREST'))
    .flatMap((o) =>
      o.payments
        .filter((p) => p.accountId === account.id)
        .map((p) => ({
          date: p.date,
          fee: o.kind === 'FEE' ? String(p.amount) : '0',
          interest: o.kind === 'INTEREST' ? String(p.amount) : '0',
        })),
    );
  let changed = false;
  const source = t.source
    ? await tx.account.findFirst({ where: { id: t.source, archivedOn: null, type: { portfolioId } } })
    : null;
  const dues = new Set([
    ...bills.map((b) => b.due),
    ...rows.flatMap((o) => {
      const due = o.creditKey?.startsWith(account.id + '/') ? o.creditKey.split('/')[1] : undefined;
      return due ? [toDateOnly(due)] : [];
    }),
  ]);
  const writes = deferredWrites();
  for (const due of dues) {
    const bill = bills.find((b) => b.due === due);
    const previous = rows.find(
      (o) =>
        o.creditKey === account.id + '/' + due &&
        o.kind === 'TRANSFER_IN' &&
        !o.suspended &&
        !o.closed &&
        !o.cancelled,
    );
    if (previous && bill && progressOf(previous).outstanding !== bill.remaining) changed = true;
    const deadline = t.strategy === 'MIN' && active?.due === due && t.paymentDue ? t.paymentDue : due;
    const paymentDate = plusDays(deadline, -t.leadDays);
    schedulePaymentWrites(
      writes,
      portfolioId,
      account,
      t,
      rows,
      due,
      t.planning === 'AUTO' && source && source.opening <= paymentDate && bill ? bill.remaining : ZERO,
      paymentDate,
    );
  }
  const context: CreditContext = { t, rows, bills, now, balance, minimum, alerts, costs, changed, writes };
  return context;
}
type Bill = ReturnType<typeof obligations>[number];
export type CreditContext = {
  t: Policy;
  rows: Row[];
  bills: Bill[];
  now: string;
  balance: bigint;
  minimum: bigint;
  alerts: string[];
  costs: { date: string; fee: string; interest: string }[];
  changed: boolean;
  writes: DeferredWrites;
};
