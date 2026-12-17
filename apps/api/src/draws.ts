import { ConflictException, BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { allowance, drawPlan, plusDays, progress, signed, type Draw } from '@mintyflow/core';
import type { Account, Prisma } from './generated/prisma/client.js';
import type { Policy } from './credit.js';
import { today } from './schedule.js';
import { deferredWrites } from './writes.js';
type Tx = Prisma.TransactionClient;
export type DrawsReport = {
  draws: { date: string; blocked: boolean; group: string; value: string; fee: string; over: boolean }[];
  usage: { used: string; free: string; next: string; exceeded: boolean };
  links: { group: string | null; date: string; amount: string }[];
};
type Row = Prisma.OperationGetPayload<{ include: { payments: true } }>;
const sumPaid = (o: Row, date: string) => o.payments.reduce((s, p) => s + (p.date <= date ? p.amount : 0n), 0n);
function testRule(t: Policy, d: Draw, p: Row, date: string, available: bigint, free: bigint, actual = false) {
  return drawPlan(
    t,
    { ...d, date },
    {
      due: p.due,
      amount: p.amount,
      paid: sumPaid(p, date),
      planned: actual ? 0n : progress(p).outstanding,
      available,
      free,
    },
  );
}
export async function checkDraw(tx: Tx, row: Row, date: string) {
  if (!row.creditKey?.includes(':draw/')) return;
  const card = await tx.account.findUniqueOrThrow({ where: { id: row.accountId! } });
  const t = card.credit as Policy;
  const rule = t.draws.find((d) => d.group === row.creditKey!.split('/')[1]);
  const payment =
    rule &&
    (await tx.operation.findFirst({
      where: { group: rule.group, kind: 'TRANSFER_IN', accountId: card.id, purgeAt: null, suspended: false },
      include: { payments: true },
    }));
  if (!payment || !rule || testRule(t, rule, payment, date, card.limit, BigInt(t.cap), true).blocked)
    throw new ConflictException();
}
export async function planDraws(tx: Tx, portfolioId: string, card: Account, t: Policy) {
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
  const charges: { date: string; amount: bigint }[] = [],
    usage: { date: string; amount: bigint }[] = [];
  for (const o of rows.filter((r) => !r.suspended && r.accountId === card.id)) {
    const record = (date: string, amount: bigint) => {
      charges.push({ date, amount: signed(o.kind, amount) });
      if (o.kind === 'TRANSFER_OUT' && t.applies.includes(o.creditTransfer ? 'TRANSFER' : 'WITHDRAW'))
        usage.push({ date, amount });
    };
    for (const p of o.payments) if (p.accountId === card.id) record(p.date, p.amount);
    if (!o.creditKey?.startsWith(prefix)) record(o.due, progress(o).outstanding);
  }
  const draws = [];
  const schedule = t.draws
    .map((d) => {
      const payment = payments.find((p) => p.group === d.group);
      const base = payment?.payments.at(-1)?.date ?? payment?.due ?? t.start;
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
        type: { portfolioId, base: { notIn: ['CREDIT', 'LOAN', 'BROKERAGE'] } },
        archivedOn: null,
      },
    });
    const available = charges.reduce((sum, c) => sum + (c.date <= date ? c.amount : 0n), card.limit + card.balance);
    const free = t.applies.includes('WITHDRAW') ? allowance(t, date, usage).free : card.limit;
    const result = payment ? testRule(t, d, payment, date, available, free) : { value: 0n, fee: 0n, blocked: true };
    const { value, fee } = result;
    const blocked = result.blocked || !destination || destination.opening > date || date < card.opening;
    draws.push({ date, blocked, group: d.group, value: String(value), fee: String(fee), over: value > free });
    if (blocked) continue;
    keep.add(creditKey);
    charges.push({ date, amount: -value - fee });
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
            data: { ...common, ...data, position, kind },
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
  const { used, free, next } = allowance(t, today(), usage);
  const report: DrawsReport = {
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
        where: { id: d.destination, type: { portfolioId, base: { notIn: ['LOAN', 'CREDIT', 'BROKERAGE'] } } },
      }))
    )
      throw new BadRequestException();
  }
}
