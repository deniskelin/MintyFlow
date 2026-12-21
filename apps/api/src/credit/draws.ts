import { ConflictException, BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  addCalendarMonths,
  drawAllowances,
  hasInterestAllowance,
  min,
  monthDayDate,
  previousPaymentDate,
  withdrawalUsage,
  type CreditEvent,
  drawPlan,
  plusDays,
  signed,
  kopeks,
  toDateOnly,
  ZERO,
  type DateOnly,
  type Draw,
  type Kopeks,
} from '@mintyflow/core';
import { progressOf } from '../core-adapters.js';
import type { Account, Prisma } from '../generated/prisma/client.js';
import type { Policy } from './policy.js';
import { CreditPolicyStore } from '../storage/credit.js';
import { deferredWrites } from '../writes.js';
type Tx = Prisma.TransactionClient;
function amounts({ used, free, next, planned, after }: ReturnType<typeof withdrawalUsage>['fee']) {
  return { used: String(used), free: String(free), next, planned: String(planned), after: String(after) };
}
export type DrawsReport = {
  withdrawalUsage: { fee: ReturnType<typeof amounts>; interest: ReturnType<typeof amounts> | null };
  draws: { date: string; blocked: boolean; group: string; value: string; fee: string; over: boolean }[];
  usage: { used: string; free: string; next: string; exceeded: boolean };
  links: { group: string | null; date: string; amount: string }[];
};
type Row = Prisma.OperationGetPayload<{ include: { payments: true } }>;
const sumPaid = (o: Row, date: DateOnly) => o.payments.reduce((s, p) => s + (p.date <= date ? p.amount : 0n), 0n);
function testRule(
  t: Policy,
  d: Draw,
  p: Row,
  date: DateOnly,
  available: bigint,
  limits: ReturnType<typeof drawAllowances>,
  actual = false,
) {
  return drawPlan(
    t,
    { ...d, date },
    {
      due: toDateOnly(p.due),
      amount: kopeks(p.amount),
      paid: kopeks(sumPaid(p, date)),
      planned: actual ? ZERO : progressOf(p).outstanding,
      available: kopeks(available),
      ...limits,
    },
  );
}
export async function checkDraw(tx: Tx, row: Row, date: string, value: bigint) {
  if (!row.creditKey?.includes(':draw/')) return;
  const card = await tx.account.findUniqueOrThrow({ where: { id: row.accountId! } });
  const t = CreditPolicyStore.decode(card.credit);
  const rule = t.draws.find((d) => d.group === row.creditKey!.split('/')[1]);
  const payment =
    rule &&
    (await tx.operation.findFirst({
      where: { group: rule.group, kind: 'TRANSFER_IN', accountId: card.id, purgeAt: null, suspended: false },
      include: { payments: true },
    }));
  if (!payment || !rule || payment.cancelled) throw new ConflictException();
  const day = toDateOnly(date);
  const actual = await tx.payment.findMany({
    where: { accountId: card.id, date: { lte: date }, operation: { purgeAt: null } },
    select: { amount: true, date: true, operation: { select: { kind: true, creditTransfer: true } } },
  });
  const events: CreditEvent[] = actual
    .filter((p) => p.operation.kind === 'TRANSFER_OUT')
    .map((p) => ({
      amount: kopeks(p.amount),
      date: toDateOnly(p.date),
      planned: false,
      kind: p.operation.creditTransfer ? 'TRANSFER' : 'WITHDRAW',
    }));
  const available = actual.reduce(
    (total, p) => total + signed(p.operation.kind, kopeks(p.amount)),
    card.limit + card.balance,
  );
  const limits = limitsFor(t, day, events, card.limit);
  const result = testRule(t, rule, payment, day, available, limits, true);
  if (
    result.blocked ||
    ((rule.kind === 'BOTH' || rule.kind === 'INTEREST_FREE' || rule.kind === 'FREE') && value > result.value)
  )
    throw new ConflictException();
}
function limitsFor(
  t: Policy,
  date: DateOnly,
  events: CreditEvent[],
  limit: bigint,
  kind: 'WITHDRAW' | 'TRANSFER' = 'WITHDRAW',
) {
  const amounts = drawAllowances(t, date, events, kind);
  return t.applies.includes(kind) ? amounts : { ...amounts, free: kopeks(limit) };
}
type PlanBill = {
  due: DateOnly;
  amount: Kopeks;
  paid: Kopeks;
  covered: Kopeks;
  late: boolean;
};
function recurringCovered(bill: PlanBill, cardId: string, rows: Row[]) {
  if (bill.late) return false;
  let covered = bill.paid + bill.covered;
  const auto = rows.find(
    (o) =>
      o.accountId === cardId &&
      o.kind === 'TRANSFER_IN' &&
      o.transfer === 'REPAY' &&
      o.creditKey === cardId + '/' + bill.due &&
      !o.cancelled &&
      !o.suspended &&
      !o.closed &&
      !o.purgeAt,
  );
  if (auto && toDateOnly(auto.due) <= bill.due) covered += progressOf(auto).outstanding;
  return covered >= bill.amount;
}
export async function planDraws(
  tx: Tx,
  portfolioId: string,
  card: Account,
  t: Policy,
  now: string,
  bills: readonly PlanBill[] = [],
) {
  const prefix = card.id + ':draw/';
  const recurringPrefix = card.id + ':recurring/';
  const rows = await tx.operation.findMany({
    where: {
      portfolioId,
      purgeAt: null,
      OR: [
        { accountId: card.id, suspended: false },
        { creditKey: { startsWith: prefix } },
        { creditKey: { startsWith: recurringPrefix } },
      ],
    },
    include: { payments: true },
    orderBy: { position: 'asc' },
  });
  const outgoing = rows.filter((o) => o.kind === 'TRANSFER_OUT' && o.creditKey?.startsWith(prefix));
  const recurringOutgoing = rows.filter(
    (o) => o.kind === 'TRANSFER_OUT' && o.creditKey?.startsWith(recurringPrefix),
  );
  const payments = rows.filter((o) => o.accountId === card.id && o.transfer === 'REPAY' && o.group && !o.cancelled);
  type Ordered = { position?: bigint; key?: string | undefined };
  const withdrawals: (CreditEvent & Ordered)[] = [];
  const charges: ({ date: DateOnly; amount: Kopeks; planned: boolean } & Ordered)[] = [];
  for (const o of rows.filter((r) => !r.suspended && r.accountId === card.id)) {
    const record = (date: DateOnly, amount: Kopeks, planned = false) => {
      charges.push({
        date,
        amount: signed(o.kind, amount),
        planned,
        position: o.position,
        key: o.creditKey ?? undefined,
      });
      if (o.kind === 'TRANSFER_OUT' && amount)
        withdrawals.push({
          date,
          amount,
          planned,
          position: o.position,
          key: o.creditKey ?? undefined,
          kind: o.creditTransfer ? 'TRANSFER' : 'WITHDRAW',
        });
    };
    for (const p of o.payments) if (p.accountId === card.id) record(toDateOnly(p.date), kopeks(p.amount));
    if ((!o.creditKey?.startsWith(prefix) && !o.creditKey?.startsWith(recurringPrefix)) || o.payments.length)
      record(toDateOnly(o.due), progressOf(o).outstanding, true);
  }
  const draws = [];
  const schedule = t.draws
    .map((d) => {
      const payment = payments.find((p) => p.group === d.group);
      const base = toDateOnly(payment?.payments.at(-1)?.date ?? payment?.due ?? t.start);
      const old = outgoing.find((o) => o.creditKey === prefix + d.group);
      return { d, payment, old, date: d.date || plusDays(base, d.offset) };
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.old && b.old ? Number(a.old.position - b.old.position) : Number(!!b.old) - Number(!!a.old)),
    );
  const keep = new Set<string>();
  const writes = deferredWrites();
  for (const { d, payment, date, old } of schedule) {
    const creditKey = prefix + d.group;

    if (old && (old.cancelled || old.closed || old.payments.length)) continue;
    const destination = await tx.account.findFirst({
      where: {
        id: d.destination,
        type: { portfolioId, base: { notIn: ['CREDIT', 'LOAN', 'BROKERAGE', 'RECEIVABLE'] } },
        archivedOn: null,
      },
    });
    // Факт уже отражён на счёте. Внутри дня из плана учитываем только предыдущие позиции.
    const before = (event: Ordered & { date: DateOnly; planned: boolean }) =>
      event.date < date ||
      (event.date === date &&
        (!event.planned || !old || event.position === undefined || event.position < old.position));
    const available = kopeks(
      charges.reduce((sum, c) => sum + (before(c) ? c.amount : 0n), card.limit + card.balance),
    );
    const limits = limitsFor(t, date, withdrawals.filter(before), card.limit);
    const free = limits.free;
    const result = payment
      ? testRule(t, d, payment, date, available, limits)
      : { value: ZERO, fee: ZERO, blocked: true };
    const { value, fee } = result;
    const blocked = result.blocked || !destination || destination.opening > date || date < card.opening;
    draws.push({ date, blocked, group: d.group, value: String(value), fee: String(fee), over: value > free });
    if (blocked) continue;
    keep.add(creditKey);
    charges.push({ date, planned: true, amount: kopeks(-(value as bigint) - (fee as bigint)) });
    withdrawals.push({ date, amount: value, planned: true, kind: 'WITHDRAW' });

    const group = old?.group ?? randomUUID();
    const common = {
      portfolioId,
      group,
      creditKey,
      authorId: t.authorId,
      transfer: 'WITHDRAW',
      name: '',
      comment: '',
    };
    let position = old?.position;
    for (const kind of ['TRANSFER_OUT', 'TRANSFER_IN', 'FEE'] as const) {
      const existing = rows.find((o) => o.group === group && o.kind === kind);
      const amount = kind === 'FEE' ? fee : value;
      if (!amount) {
        if (existing && !existing.suspended)
          writes.add(async (tx) => {
            await tx.operation.update({ where: { id: existing.id }, data: { suspended: true } });
          });
        continue;
      }
      const accountId = kind === 'TRANSFER_IN' ? d.destination : card.id;
      const data = { accountId, amount, planned: date, due: date, suspended: false };
      if (existing) {
        if (
          existing.suspended ||
          existing.due !== date ||
          existing.amount !== amount ||
          existing.accountId !== accountId
        )
          writes.add(async (tx) => {
            await tx.operation.update({ where: { id: existing.id }, data });
          });
      } else {
        // Создания одной группы выполняются по порядку: позиция берётся у первого созданного шага.
        writes.add(async (tx) => {
          const created: { position: bigint } = await tx.operation.create({
            data: { ...common, ...data, ...(position !== undefined ? { position } : {}), kind },
            select: { position: true },
          });
          position = created.position;
        });
      }
    }
  }
  if (t.recurringDraw) {
    let blockedReported = false;
    const rule = t.recurringDraw;
    const destination = await tx.account.findFirst({
      where: {
        id: rule.destination,
        type: { portfolioId, base: { notIn: ['CREDIT', 'LOAN', 'BROKERAGE', 'RECEIVABLE'] } },
        archivedOn: null,
      },
    });
    const start = toDateOnly(now);
    for (let offset = 0; offset <= 12; offset++) {
      const date = monthDayDate(addCalendarMonths(start, offset), rule.day);
      if (date < start) continue;
      const key = recurringPrefix + date;
      const old = recurringOutgoing.find((o) => o.creditKey === key);
      if (old && (old.cancelled || old.closed || old.payments.length)) continue;
      const deadline = previousPaymentDate(date, t.paymentDay);
      const dueBills = bills.filter((b) => b.due === deadline);
      const past = bills.filter(
        (b) => b.due < deadline && b.amount > b.paid && !recurringCovered(b, card.id, rows),
      );
      if (!dueBills.length && !past.length) continue;
      const condition =
        dueBills.length > 0 && dueBills.every((b) => recurringCovered(b, card.id, rows)) && !past.length;
      const available = kopeks(
        charges.reduce(
          (sum, c) => sum + (c.key !== key && c.date <= date ? c.amount : 0n),
          card.limit + card.balance,
        ),
      );
      const limits = limitsFor(
        t,
        date,
        withdrawals.filter((w) => w.key !== key && w.date <= date),
        card.limit,
        'TRANSFER',
      );
      const interestFree = 'interestFree' in limits ? limits.interestFree : undefined;
      const hasBoth =
        hasInterestAllowance(t, 'TRANSFER') && t.applies.includes('TRANSFER') && interestFree !== undefined;
      const value = hasBoth
        ? min(min(kopeks(available > ZERO ? available : ZERO), limits.free), interestFree)
        : ZERO;
      const blocked =
        !condition || !destination || destination.opening > date || date < card.opening || value <= ZERO;
      if (!blocked || !blockedReported) {
        draws.push({ date, blocked, group: old?.group ?? card.id, value: String(value), fee: '0', over: false });
        if (blocked) blockedReported = true;
      }
      if (blocked) continue;
      keep.add(key);
      charges.push({ date, planned: true, amount: kopeks(-(value as bigint)), key });
      withdrawals.push({ date, amount: value, planned: true, kind: 'TRANSFER', key });
      const group = old?.group ?? randomUUID();
      const common = {
        portfolioId,
        group,
        creditKey: key,
        authorId: t.authorId,
        transfer: 'WITHDRAW',
        creditTransfer: true,
        name: '',
        comment: '',
      };
      let position = old?.position;
      for (const kind of ['TRANSFER_OUT', 'TRANSFER_IN'] as const) {
        const existing = rows.find((o) => o.group === group && o.kind === kind);
        const accountId = kind === 'TRANSFER_IN' ? rule.destination : card.id;
        const data = { accountId, amount: value, planned: date, due: date, suspended: false, creditTransfer: true };
        if (existing) {
          if (
            existing.suspended ||
            existing.due !== date ||
            existing.amount !== value ||
            existing.accountId !== accountId ||
            !existing.creditTransfer
          )
            writes.add(async (tx) => {
              await tx.operation.update({ where: { id: existing.id }, data });
            });
        } else {
          writes.add(async (tx) => {
            const created: { position: bigint } = await tx.operation.create({
              data: { ...common, ...data, ...(position !== undefined ? { position } : {}), kind },
              select: { position: true },
            });
            position = created.position;
          });
        }
      }
    }
  }
  for (const o of [...outgoing, ...recurringOutgoing])
    if (!o.suspended && !o.closed && !o.payments.length && !keep.has(o.creditKey!))
      writes.add(async (tx) => {
        await tx.operation.updateMany({ where: { group: o.group }, data: { suspended: true } });
      });
  const { fee, interest } = withdrawalUsage(t, toDateOnly(now), withdrawals);
  const { used, free, next } = fee;
  const report: DrawsReport = {
    withdrawalUsage: { fee: amounts(fee), interest: interest ? amounts(interest) : null },
    draws,
    usage: { used: String(used), free: String(free), next, exceeded: used > BigInt(t.cap) },
    links: payments.map((o) => ({ group: o.group, date: o.due, amount: String(o.amount) })),
  };
  return { report, writes };
}
export async function validateDraws(tx: Tx, portfolioId: string, id: string, t: Policy) {
  if (new Set(t.draws.map((d) => d.group)).size !== t.draws.length) throw new BadRequestException();
  if (
    t.recurringDraw &&
    !(await tx.account.findFirst({
      where: {
        id: t.recurringDraw.destination,
        archivedOn: null,
        type: { portfolioId, base: { notIn: ['LOAN', 'CREDIT', 'BROKERAGE', 'RECEIVABLE'] } },
      },
    }))
  )
    throw new BadRequestException();
  for (const d of t.draws) {
    if (
      !(await tx.operation.findFirst({
        where: { portfolioId, group: d.group, accountId: id, transfer: 'REPAY', kind: 'TRANSFER_IN' },
      })) ||
      !(await tx.account.findFirst({
        where: {
          id: d.destination,
          type: { portfolioId, base: { notIn: ['LOAN', 'CREDIT', 'BROKERAGE', 'RECEIVABLE'] } },
        },
      }))
    )
      throw new BadRequestException();
  }
}
