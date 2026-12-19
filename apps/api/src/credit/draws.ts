import { ConflictException, BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  allowance,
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
function testRule(t: Policy, d: Draw, p: Row, date: DateOnly, available: bigint, free: bigint, actual = false) {
  return drawPlan(
    t,
    { ...d, date },
    {
      due: toDateOnly(p.due),
      amount: kopeks(p.amount),
      paid: kopeks(sumPaid(p, date)),
      planned: actual ? ZERO : progressOf(p).outstanding,
      available: kopeks(available),
      free: kopeks(free),
    },
  );
}
export async function checkDraw(tx: Tx, row: Row, date: string) {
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
  if (!payment || !rule || testRule(t, rule, payment, toDateOnly(date), card.limit, BigInt(t.cap), true).blocked)
    throw new ConflictException();
}
export async function planDraws(tx: Tx, portfolioId: string, card: Account, t: Policy, now: string) {
  const prefix = card.id + ':draw/';
  const rows = await tx.operation.findMany({
    where: {
      portfolioId,
      purgeAt: null,
      OR: [{ accountId: card.id, suspended: false }, { creditKey: { startsWith: prefix } }],
    },
    include: { payments: true },
    orderBy: { position: 'asc' },
  });
  const outgoing = rows.filter((o) => o.kind === 'TRANSFER_OUT' && o.creditKey?.startsWith(prefix));
  const payments = rows.filter((o) => o.accountId === card.id && o.transfer === 'REPAY' && o.group && !o.cancelled);
  const withdrawals: CreditEvent[] = [];
  const charges: { date: DateOnly; amount: Kopeks }[] = [],
    usage: { date: DateOnly; amount: Kopeks }[] = [];
  for (const o of rows.filter((r) => !r.suspended && r.accountId === card.id)) {
    const record = (date: DateOnly, amount: Kopeks, planned = false) => {
      charges.push({ date, amount: signed(o.kind, amount) });
      if (o.kind === 'TRANSFER_OUT' && amount)
        withdrawals.push({ date, amount, planned, kind: o.creditTransfer ? 'TRANSFER' : 'WITHDRAW' });
      if (o.kind === 'TRANSFER_OUT' && t.applies.includes(o.creditTransfer ? 'TRANSFER' : 'WITHDRAW'))
        usage.push({ date, amount });
    };
    for (const p of o.payments) if (p.accountId === card.id) record(toDateOnly(p.date), kopeks(p.amount));
    if (!o.creditKey?.startsWith(prefix) || o.payments.length)
      record(toDateOnly(o.due), progressOf(o).outstanding, true);
  }
  const draws = [];
  const schedule = t.draws
    .map((d) => {
      const payment = payments.find((p) => p.group === d.group);
      const base = toDateOnly(payment?.payments.at(-1)?.date ?? payment?.due ?? t.start);
      return { d, payment, date: d.date || plusDays(base, d.offset) };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const keep = new Set<string>();
  const writes = deferredWrites();
  for (const { d, payment, date } of schedule) {
    const creditKey = prefix + d.group;
    const old = outgoing.find((o) => o.creditKey === creditKey);
    if (old && (old.cancelled || old.closed || old.payments.length)) continue;
    const destination = await tx.account.findFirst({
      where: {
        id: d.destination,
        type: { portfolioId, base: { notIn: ['CREDIT', 'LOAN', 'BROKERAGE', 'RECEIVABLE'] } },
        archivedOn: null,
      },
    });
    const available = kopeks(
      charges.reduce((sum, c) => sum + (c.date <= date ? c.amount : 0n), card.limit + card.balance),
    );
    const free = t.applies.includes('WITHDRAW') ? allowance(t, date, usage).free : kopeks(card.limit);
    const result = payment
      ? testRule(t, d, payment, date, available, free)
      : { value: ZERO, fee: ZERO, blocked: true };
    const { value, fee } = result;
    const blocked = result.blocked || !destination || destination.opening > date || date < card.opening;
    draws.push({ date, blocked, group: d.group, value: String(value), fee: String(fee), over: value > free });
    if (blocked) continue;
    keep.add(creditKey);
    charges.push({ date, amount: kopeks(-(value as bigint) - (fee as bigint)) });
    withdrawals.push({ date, amount: value, planned: true, kind: 'WITHDRAW' });
    if (t.applies.includes('WITHDRAW')) usage.push({ date, amount: value });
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
  for (const o of outgoing)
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
