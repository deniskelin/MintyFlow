import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { fxSchema, type AccountInput, type CurrencyBook } from '@mintyflow/contracts';
import { planValuation, currencyPosition, rateAt, rubleValue, type ExchangeRate } from '@mintyflow/core';
import type { Account, OperationKind, Prisma } from './generated/prisma/client.js';
import type { WritePortfolioRequest } from './portfolio-request.js';
import { today } from './schedule.js';

type Tx = Prisma.TransactionClient;
type Entry = CurrencyBook['entries'][number];

function quote(currency: string, date: string, micros?: string) {
  if (!micros || !/^[1-9]\d{0,11}$/.test(micros) || date > today()) throw new BadRequestException();
  return { currency, date, micros };
}
function checked(value: bigint) {
  if (value > 999999999999999999n || value < -999999999999999999n) throw new BadRequestException();
  return value;
}
export async function openingValue(
  ctx: WritePortfolioRequest,
  body: AccountInput,
  base: string,
  date: string,
  minor: bigint,
) {
  const currency = body.currency ?? 'RUB';
  if (currency === 'RUB') return { balance: minor };
  if (!['USD', 'EUR', 'CNY'].includes(currency) || !['DEBIT', 'CASH', 'SAVINGS', 'BROKERAGE'].includes(base))
    throw new BadRequestException();
  if (date > today()) throw new BadRequestException();
  const known = await ctx.tx.currencyRate.findFirst({
    where: { portfolioId: ctx.portfolioId, currency, date: { lte: date } },
    orderBy: { date: 'desc' },
  });
  const rate = known
    ? { currency, date: known.date, micros: String(known.micros) }
    : quote(currency, date, body.micros);
  if (body.micros && rate.micros !== body.micros) throw new ConflictException();
  if (!known)
    await ctx.tx.currencyRate.create({
      data: { portfolioId: ctx.portfolioId, ...rate, micros: BigInt(rate.micros) },
    });
  const balance = checked(rubleValue(minor, rate));
  return {
    currency,
    balance,
    fx: {
      version: 1,
      rates: [rate],
      entries: [
        {
          id: 'opening',
          kind: 'OPEN',
          minor: String(minor),
          rub: String(balance),
          date,
          micros: rate.micros,
          rateDate: rate.date,
          name: body.name,
        },
      ],
    },
  };
}
function readBook(account: Account, date: string) {
  const book = fxSchema.parse(account.fx);
  if (date < book.entries.at(-1)!.date || date > today()) throw new BadRequestException();
  return book;
}
function current(book: CurrencyBook, currency: string, date: string) {
  const rate = rateAt(book.rates, currency, date);
  if (!rate) throw new BadRequestException();
  return rate;
}
function description(minor: bigint, rate: ExchangeRate) {
  const value = (minor < 0n ? '-' : '') + String(minor < 0n ? -minor : minor).padStart(3, '0');
  const scale = rate.micros.padStart(7, '0');
  return (
    value.slice(0, -2) +
    ',' +
    value.slice(-2) +
    ' ' +
    rate.currency +
    ' × ' +
    scale.slice(0, -6) +
    ',' +
    scale.slice(-6) +
    ' ₽ · ' +
    rate.date
  );
}
// При открытии задним числом воспроизводим уже известные переоценки только на новом счёте.
export async function replayOpening(ctx: WritePortfolioRequest, account: Account) {
  if (!account.fx) return;
  const rates = await ctx.tx.currencyRate.findMany({
    where: { portfolioId: ctx.portfolioId, currency: account.currency, date: { gt: account.opening } },
    orderBy: { date: 'asc' },
  });
  const book = fxSchema.parse(account.fx);
  for (const rate of rates) {
    await currencyMovement(
      ctx,
      account,
      rate.date,
      {
        name: 'Переоценка',
        movement: { kind: 'RATE', revision: book.entries.length },
        micros: String(rate.micros),
      },
      book,
    );
  }
}
type Plan = NonNullable<CurrencyBook['plans']>[number];
function estimate(minor: bigint, account: Account, date: string, book: CurrencyBook) {
  const result = planValuation(minor, account.currency, date, today(), book.rates);
  if (!result || result.rub <= 0n) throw new BadRequestException();
  return { amount: checked(result.rub), comment: description(minor, result.rate), rate: result.rate };
}
async function repricePlans(tx: Tx, account: Account, book: CurrencyBook) {
  for (const plan of book.plans ?? []) {
    const { amount, comment, rate } = estimate(BigInt(plan.minor), account, plan.date, book);
    if (plan.rateDate === rate.date && plan.micros === rate.micros) continue;
    const updated = await tx.operation.update({ where: { id: plan.id }, data: { amount, comment } });
    Object.assign(plan, {
      rub: String(amount),
      micros: rate.micros,
      rateDate: rate.date,
      revision: updated.revision,
    });
  }
}
export async function currencyMovement(
  ctx: WritePortfolioRequest,
  account: Account,
  date: string,
  body: AccountInput,
  replay?: CurrencyBook,
) {
  const { tx, userId, portfolioId } = ctx;
  const movement = body.movement!;
  if (!account.fx || body.edit || body.renameOnly) throw new BadRequestException();
  const { kind } = movement;
  const planning = kind === 'PLAN_EXPENSE' || kind === 'PLAN_INCOME';
  const book = replay ?? (planning ? fxSchema.parse(account.fx) : readBook(account, date));
  if (movement.revision !== book.entries.length + (book.plansCreated ?? 0)) throw new ConflictException();
  if (planning) {
    if (!movement.minor || date <= today()) throw new BadRequestException();
    const { amount, comment, rate } = estimate(BigInt(movement.minor), account, date, book);
    const flow = kind === 'PLAN_INCOME' ? 'INCOME' : 'EXPENSE';
    const op = await tx.operation.create({
      data: {
        portfolioId,
        authorId: userId,
        accountId: account.id,
        kind: flow,
        planned: date,
        due: date,
        amount,
        name: body.name.trim(),
        comment,
      },
    });
    book.plansCreated = (book.plansCreated ?? 0) + 1;
    (book.plans ??= []).push({
      id: op.id,
      name: op.name,
      kind: flow,
      date,
      minor: movement.minor,
      rub: String(amount),
      micros: rate.micros,
      rateDate: rate.date,
      revision: op.revision,
    });
    await tx.account.update({ where: { id: account.id }, data: { fx: book } });
    return;
  }
  if (kind === 'RATE') book.rates.unshift(quote(account.currency, date, body.micros));
  const rate = current(book, account.currency, date);
  const name = body.name.trim();
  const batch = randomUUID();
  async function post(
    accountId: string,
    kind: OperationKind,
    value: bigint,
    comment: string,
    group: string | null = null,
  ) {
    if (value <= 0n) throw new BadRequestException();
    const amount = checked(value);
    const op = await tx.operation.create({
      data: {
        portfolioId,
        authorId: userId,
        kind,
        accountId,
        planned: date,
        due: date,
        amount,
        name: kind === 'ADJUST_UP' || kind === 'ADJUST_DOWN' ? 'Переоценка и округление' : name,
        comment,
        group,
        transfer: group ? 'TRANSFER' : null,
        closed: true,
        payments: { create: { accountId, date, amount, authorId: userId, batch: group } },
      },
    });
    return op.id;
  }
  async function settle(target: Account, ledger: CurrencyBook, applied: ExchangeRate) {
    const { minor, balance, adjustment: difference } = currencyPosition(ledger.entries, applied);
    checked(balance);
    if (minor < 0n && target.forbidNegative && ledger.entries.at(-1)?.kind !== 'RATE')
      throw new BadRequestException();
    if (difference !== 0n) {
      const kind = difference > 0n ? 'ADJUST_UP' : 'ADJUST_DOWN';
      const id = await post(
        target.id,
        kind,
        difference > 0n ? difference : -difference,
        'Переоценка и округление · ' + description(minor, applied),
      );
      ledger.entries.push({
        id,
        date,
        kind,
        minor: '0',
        rub: String(difference),
        name: 'Переоценка и округление',
        micros: applied.micros,
        rateDate: applied.date,
      });
    }
    await tx.account.update({ where: { id: target.id }, data: { fx: ledger } });
  }
  if (kind === 'RATE') {
    const record = { id: batch, kind, date, name, minor: '0', rub: '0', micros: rate.micros, rateDate: date };
    if (!replay) {
      const key = { portfolioId, currency: account.currency, date };
      const micros = BigInt(rate.micros);
      await tx.currencyRate.upsert({
        where: { portfolioId_currency_date: key },
        create: { ...key, micros },
        update: { micros },
      });
      const others = await tx.account.findMany({
        where: { id: { not: account.id }, type: { portfolioId }, currency: account.currency },
      });
      for (const other of others) {
        if (other.archivedOn && date >= other.archivedOn) {
          const saved = fxSchema.parse(other.fx);
          saved.rates.unshift(rate);
          await tx.account.update({ where: { id: other.id }, data: { fx: saved } });
          continue;
        }
        if (date < other.opening) throw new BadRequestException();
        const ledger = readBook(other, date);
        ledger.rates.unshift(rate);
        ledger.entries.push(record);
        await repricePlans(tx, other, ledger);
        await settle(other, ledger, rate);
      }
    }
    book.entries.push(record);
    await repricePlans(tx, account, book);
  } else if (kind === 'EXECUTE') {
    const plan = book.plans?.find((p) => p.id === movement.planId);
    if (!plan || date !== today()) throw new ConflictException();
    const minor = BigInt(plan.minor);
    const amount = checked(rubleValue(minor, rate));
    if (amount <= 0n) throw new BadRequestException();
    const sign = plan.kind === 'INCOME' ? 1n : -1n;
    await tx.operation.update({
      where: { id: plan.id },
      data: {
        closed: true,
        amount,
        comment: description(minor, rate),
        payments: { create: { accountId: account.id, amount, date, authorId: userId } },
      },
    });
    const { revision } = await tx.operation.findUniqueOrThrow({
      where: { id: plan.id },
      select: { revision: true },
    });
    book.plans = book.plans!.filter((p) => p.id !== plan.id);
    book.entries.push({
      id: plan.id,
      kind: plan.kind,
      date,
      name: plan.name,
      minor: String(sign * minor),
      rub: String(sign * amount),
      micros: rate.micros,
      rateDate: rate.date,
      revision,
    });
  } else {
    if (!movement.minor) throw new BadRequestException();
    const minor = BigInt(movement.minor);
    const value = rubleValue(minor, rate);
    const sign = kind === 'EXPENSE' || kind === 'TRANSFER_OUT' ? -1n : 1n;
    let comment = description(minor, rate);
    const entry: Entry = {
      id: '',
      kind,
      date,
      name,
      minor: String(sign * minor),
      rub: String(sign * value),
      micros: rate.micros,
      rateDate: rate.date,
    };
    if (kind === 'TRANSFER_IN' || kind === 'TRANSFER_OUT') {
      if (!movement.other || !movement.received || movement.other === account.id) throw new BadRequestException();
      const other = await tx.account.findFirst({
        where: {
          id: movement.other,
          type: { portfolioId, base: { in: ['CASH', 'DEBIT', 'SAVINGS', 'BROKERAGE'] } },
          archivedOn: null,
          opening: { lte: date },
        },
      });
      if (!other) throw new NotFoundException();
      const peerBook = other.fx ? readBook(other, date) : undefined;
      const peerRate = current(peerBook ?? { version: 1, rates: [], entries: [] }, other.currency, date);
      const peerMinor = BigInt(movement.received);
      if (other.currency === account.currency && peerMinor !== minor) throw new BadRequestException();
      const peerValue = rubleValue(peerMinor, peerRate);
      const peerKind = kind === 'TRANSFER_OUT' ? 'TRANSFER_IN' : 'TRANSFER_OUT';
      comment += ' ↔ ' + description(peerMinor, peerRate);
      entry.peerAccountId = other.id;
      entry.peerRub = String(peerValue);
      entry.group = batch;
      if (!peerBook && peerKind === 'TRANSFER_OUT') {
        const { balanceAt } = await import('./operations.js');
        if ((await balanceAt(tx, other, date)) < peerValue) throw new BadRequestException();
      }
      entry.peer = await post(other.id, peerKind, peerValue, comment, batch);
      entry.id = await post(account.id, kind, value, comment, batch);
      if (peerBook) {
        peerBook.entries.push({
          id: entry.peer,
          peer: entry.id,
          group: batch,
          peerAccountId: account.id,
          peerRub: String(value),
          kind: peerKind,
          date,
          name,
          minor: String(-sign * peerMinor),
          rub: String(-sign * peerValue),
          micros: peerRate.micros,
          rateDate: peerRate.date,
        });
        await settle(other, peerBook, peerRate);
      }
    } else entry.id = await post(account.id, kind, value, comment);
    book.entries.push(entry);
  }
  await settle(account, book, rate);
}

// Все пути записи, включая импорт и повтор очереди, должны сохранять обе стороны факта.
export async function validateCurrencyBooks(tx: Tx, portfolioId: string) {
  const accounts = await tx.account.findMany({
    where: { type: { portfolioId }, currency: { not: 'RUB' } },
    select: { id: true, fx: true },
  });
  if (!accounts.length) return;
  const ids = accounts.map((a) => a.id);
  const expected = new Map<string, { accountId: string; entry: Entry }>();
  const peers = new Map<string, Entry>();
  const plans = new Map<string, { accountId: string; plan: Plan }>();
  for (const a of accounts) {
    const book = fxSchema.parse(a.fx);
    for (const plan of book.plans ?? []) plans.set(plan.id, { accountId: a.id, plan });
    for (const entry of book.entries) {
      if (entry.kind === 'OPEN' || entry.kind === 'RATE') continue;
      expected.set(entry.id, { accountId: a.id, entry });
      if (entry.peer) peers.set(entry.peer, entry);
    }
  }
  const ops = await tx.operation.findMany({
    where: {
      portfolioId,
      OR: [
        { accountId: { in: ids } },
        { payments: { some: { accountId: { in: ids } } } },
        { id: { in: [...peers.keys(), ...expected.keys()] } },
      ],
    },
    include: { payments: true },
  });
  for (const op of ops) {
    const planned = plans.get(op.id);
    if (planned) {
      const { plan, accountId } = planned;
      if (
        op.revision !== plan.revision ||
        op.accountId !== accountId ||
        op.closed ||
        op.payments.length ||
        op.kind !== plan.kind ||
        op.amount !== BigInt(plan.rub) ||
        op.due !== plan.date
      )
        throw new BadRequestException();
      plans.delete(op.id);
      continue;
    }
    const row = expected.get(op.id);
    const payment = op.payments[0];
    if (
      !payment ||
      op.payments.length !== 1 ||
      payment.accountId !== op.accountId ||
      payment.amount !== op.amount ||
      payment.date !== (row?.entry.date ?? op.due) ||
      op.cancelled ||
      op.purgeAt ||
      op.suspended ||
      op.detached ||
      // Триггер Payment_revision_bump увеличивает ревизию при создании единственного платежа.
      op.revision !== (row?.entry.revision ?? 1) ||
      !op.closed
    )
      throw new BadRequestException();
    const peer = peers.get(op.id);
    if (
      peer &&
      (op.accountId !== peer.peerAccountId ||
        String(op.amount) !== peer.peerRub ||
        op.group !== peer.group ||
        op.due !== peer.date ||
        op.kind !== (peer.kind === 'TRANSFER_IN' ? 'TRANSFER_OUT' : 'TRANSFER_IN'))
    )
      throw new BadRequestException();
    if (row) {
      const { entry, accountId } = row;
      if (
        (entry.group ?? null) !== op.group ||
        accountId !== op.accountId ||
        entry.kind !== op.kind ||
        entry.date !== payment.date ||
        (BigInt(entry.rub) !== op.amount && BigInt(entry.rub) !== -op.amount)
      )
        throw new BadRequestException();
      expected.delete(op.id);
    } else if (!peers.has(op.id) || ids.includes(payment.accountId)) throw new BadRequestException();
    peers.delete(op.id);
  }
  if (plans.size || expected.size || peers.size) throw new BadRequestException();
}
