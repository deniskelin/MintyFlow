import {
  Body,
  BadRequestException,
  ConflictException,
  Controller,
  Headers,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { notifySystem } from './system-notifications.js';
import { createHash, randomUUID } from 'node:crypto';
import { allocate, signed, kopeks, toDateOnly } from '@mintyflow/core';
import { fxSchema } from '@mintyflow/contracts';
import type { ConfirmOperationInput, ExportInput, ImportInput, ImportPreviewRow } from '@mintyflow/contracts';
import { progressOf } from './core-adapters.js';
import { Access, AuthGuard } from './access.js';
import { operationQuery } from './accounts.js';
import { Database } from './database.js';
import { confirmPlanPayment, createOperation } from './operations.js';
import { accessible } from './portfolio-access.js';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import { PortfolioRollback } from './portfolio-write.js';
import { ReadsPlan } from './plan-read.js';
import { applyImportRules, sortedImportRules, type ImportRuleDefinition } from './import-rule-match.js';
import { classifyImportRows, matchPlan, type ImportPlan } from './statement-match.js';
import type { Prisma } from './generated/prisma/client.js';

function uniqueIds(ids: readonly string[]) {
  return [...new Set(ids)];
}

const importSelect = {
  id: true,
  revision: true,
  kind: true,
  due: true,
  planned: true,
  amount: true,
  accountId: true,
  categoryId: true,
  name: true,
  comment: true,
  tags: true,
  closed: true,
  cancelled: true,
  group: true,
  transfer: true,
  sourceId: true,
  creditKey: true,
  creditTransfer: true,
  loanPenalty: true,
  payments: { select: { date: true, amount: true, accountId: true } },
  refunds: { where: { purgeAt: null }, select: { id: true } },
} satisfies Prisma.OperationSelect;

type ImportOperation = Prisma.OperationGetPayload<{ select: typeof importSelect }>;

function importConflict(rows: readonly number[]) {
  return new ConflictException({
    code: 'import-conflict',
    rows: [...new Set(rows)].sort((a, b) => a - b),
  });
}

function matchPlansFor(existing: readonly ImportOperation[]) {
  const plans: ImportPlan[] = existing.map((operation) => {
    const { paid, outstanding } = progressOf(operation);
    return {
      id: operation.id,
      kind: operation.kind,
      due: operation.due,
      planned: operation.planned,
      amount: operation.amount,
      paid,
      outstanding,
      accountId: operation.accountId,
      categoryId: operation.categoryId,
      name: operation.name,
      comment: operation.comment,
      tags: operation.tags,
      revision: operation.revision,
      closed: operation.closed,
      cancelled: operation.cancelled,
      group: operation.group,
      transfer: operation.transfer,
      sourceId: operation.sourceId,
      creditKey: operation.creditKey,
      creditTransfer: operation.creditTransfer,
      loanPenalty: operation.loanPenalty,
      hasRefunds: operation.refunds.length > 0,
    };
  });
  const facts = existing.flatMap((operation) =>
    operation.payments.map((payment) => ({
      kind: operation.kind,
      date: payment.date,
      amount: payment.amount,
      accountId: payment.accountId,
    })),
  );
  const openPlans = existing.flatMap((operation) => {
    const { outstanding } = progressOf(operation);
    return outstanding > 0n
      ? [{ kind: operation.kind, due: operation.due, amount: outstanding, accountId: operation.accountId }]
      : [];
  });
  return { plans, facts, openPlans };
}

function searchRow(row: ImportInput['rows'][number]) {
  return {
    ...row,
    amount: BigInt(row.amount),
    accountId: row.accountId ?? null,
    categoryId: row.categoryId ?? null,
  };
}

const ruleSelect = {
  id: true,
  kind: true,
  accountId: true,
  description: true,
  normalized: true,
  categoryId: true,
  tags: true,
  enabled: true,
  position: true,
} satisfies Prisma.ImportRuleSelect;

type ImportRuleRow = Prisma.ImportRuleGetPayload<{ select: typeof ruleSelect }>;

async function loadImportRules(tx: Prisma.TransactionClient, portfolioId: string) {
  const [ruleRows, categories] = await Promise.all([
    tx.importRule.findMany({
      where: { portfolioId },
      select: ruleSelect,
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    }),
    tx.category.findMany({
      where: { portfolioId },
      select: { id: true, archived: true },
      orderBy: { id: 'asc' },
    }),
  ]);
  const rules: ImportRuleDefinition[] = sortedImportRules(
    ruleRows.map((row: ImportRuleRow) => ({
      id: row.id,
      kind: row.kind,
      accountId: row.accountId,
      description: row.description,
      normalized: row.normalized,
      categoryId: row.categoryId,
      tags: row.tags,
      enabled: row.enabled,
      position: row.position,
    })),
  );
  const activeCategories = new Set(
    categories.filter((category) => !category.archived).map((category) => category.id),
  );
  return { rules, activeCategories, categories };
}

function previewImport(
  rows: ImportInput['rows'],
  existing: readonly ImportOperation[],
  rules: readonly ImportRuleDefinition[],
  activeCategories: ReadonlySet<string>,
) {
  const { plans, facts, openPlans } = matchPlansFor(existing);
  const classified = classifyImportRows(rows.map(searchRow), { facts, openPlans, plans });
  const previewRows: ImportPreviewRow[] = classified.infos.map((info, index) => {
    const row = rows[index]!;
    const applied = applyImportRules(row, rules, activeCategories);
    return {
      classification: info.classification,
      duplicate: info.duplicate,
      ambiguous: info.ambiguous,
      suggestedPlanId: info.suggestedPlanId,
      plans: info.plans.map((match) => ({
        id: match.id,
        kind: match.kind,
        name: match.name,
        due: match.due,
        planned: match.planned,
        amount: String(match.amount),
        paid: String(match.paid),
        outstanding: String(match.outstanding),
        accountId: match.accountId,
        categoryId: match.categoryId,
        comment: match.comment,
        tags: match.tags,
        revision: match.revision,
        dateDeltaDays: match.dateDeltaDays,
        amountDelta: String(match.amountDelta),
        reasons: match.reasons,
      })),
      before: { categoryId: row.categoryId || null, tags: row.tags ?? [] },
      result: { categoryId: applied.categoryId, tags: applied.tags },
      rule: applied.rule,
    };
  });
  return { previewRows, duplicates: classified.duplicates, plans, classified };
}

function importToken(
  userId: string,
  portfolioId: string,
  rows: ImportInput['rows'],
  duplicates: readonly number[],
  existing: readonly ImportOperation[],
  rules: readonly ImportRuleDefinition[],
  categories: readonly { id: string; archived: boolean }[],
) {
  const state = existing.map((operation) => [
    operation.id,
    operation.revision,
    operation.kind,
    operation.due,
    operation.planned,
    String(operation.amount),
    operation.accountId,
    operation.categoryId,
    operation.name,
    operation.comment,
    operation.tags,
    operation.closed,
    operation.cancelled,
    operation.group,
    operation.transfer,
    operation.sourceId,
    operation.creditKey,
    operation.creditTransfer,
    operation.loanPenalty,
    operation.payments.map((payment) => [payment.date, String(payment.amount), payment.accountId]),
    operation.refunds.map((refund) => refund.id),
  ]);
  // Категория, теги и ручные пометки строки можно менять в предпросмотре без
  // пересборки токена: сервер всё равно заново применяет правила и проверяет права.
  const canonicalRows = rows.map((row) => ({
    kind: row.kind,
    date: row.date,
    amount: row.amount,
    accountId: row.accountId ?? null,
    name: row.name ?? '',
    comment: row.comment ?? '',
    done: row.done ?? false,
    allowNegative: row.allowNegative ?? null,
  }));
  const ruleState = rules.map((rule) => [
    rule.id,
    rule.kind,
    rule.accountId,
    rule.description,
    rule.normalized,
    rule.categoryId,
    rule.tags,
    rule.enabled,
    rule.position,
  ]);
  const categoryState = categories.map((category) => [category.id, category.archived]);
  return createHash('sha256')
    .update(JSON.stringify([userId, portfolioId, canonicalRows, duplicates, state, ruleState, categoryState]))
    .digest('hex');
}

async function loadImportOperations(tx: Prisma.TransactionClient, portfolioId: string) {
  return tx.operation.findMany({
    where: { ...operationQuery.where, portfolioId, kind: { in: ['INCOME', 'EXPENSE'] } },
    select: importSelect,
    orderBy: { id: 'asc' },
  });
}

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class ExchangeController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Post(':id/operations/import')
  @PortfolioWrite()
  async importRows(@Portfolio() ctx: WritePortfolioRequest, @Body() body: ImportInput) {
    const { tx, portfolioId, userId } = ctx;
    const rows = body.rows;
    const existing = await loadImportOperations(tx, portfolioId);
    const { rules, activeCategories, categories } = await loadImportRules(tx, portfolioId);
    const { previewRows, duplicates, plans } = previewImport(rows, existing, rules, activeCategories);
    const token = importToken(userId, portfolioId, rows, duplicates, existing, rules, categories);
    if (body.confirm === undefined) {
      ctx.declareNoAudit();
      throw new PortfolioRollback({ token, duplicates, rows: previewRows });
    }
    const selected = [...new Set(body.selected ?? [])].sort((a, b) => a - b);
    const conflictRows = selected.length ? selected : rows.map((_, index) => index);
    if (body.confirm !== token) throw importConflict(conflictRows);

    const choices = new Map<number, NonNullable<ImportInput['choices']>[number]>();
    for (const choice of body.choices ?? []) {
      if (choice.index >= rows.length) throw new BadRequestException();
      choices.set(choice.index, choice);
    }

    type Action =
      | { index: number; action: 'create' }
      | {
          index: number;
          action: 'confirm';
          plan: ImportPlan;
          completion: 'partial' | 'finish';
          nextDate: string | undefined;
        };
    const actions: Action[] = [];
    const usedPlans = new Map<string, number>();
    const conflicts: number[] = [];
    for (const index of selected) {
      const row = rows[index]!;
      const info = previewRows[index]!;
      const choice = choices.get(index);
      if (choice?.action === 'confirm') {
        if (row.done !== true) throw new BadRequestException();
        const plan = plans.find((item) => item.id === choice.planId);
        if (!plan || !matchPlan(searchRow(row), plan)) {
          conflicts.push(index);
          continue;
        }
        if (usedPlans.has(plan.id)) {
          conflicts.push(index, usedPlans.get(plan.id)!);
          continue;
        }
        if (choice.completion === 'partial' && BigInt(row.amount) >= plan.outstanding) {
          conflicts.push(index);
          continue;
        }
        usedPlans.set(plan.id, index);
        actions.push({
          index,
          action: 'confirm',
          plan,
          completion: choice.completion,
          nextDate: choice.nextDate,
        });
        continue;
      }
      if (info.classification === 'already-recorded' && choice === undefined) {
        conflicts.push(index);
        continue;
      }
      if (info.classification === 'plan-match' && choice === undefined) {
        conflicts.push(index);
        continue;
      }
      actions.push({ index, action: 'create' });
    }
    if (conflicts.length) throw importConflict(conflicts);

    let created = 0,
      confirmed = 0;
    for (const action of actions) {
      const row = rows[action.index]!;
      if (action.action === 'create') {
        const applied = applyImportRules(row, rules, activeCategories);
        await createOperation(tx, portfolioId, userId, {
          ...row,
          categoryId: applied.categoryId,
          tags: applied.tags,
          allowNegative: row.allowNegative ?? body.allowNegative,
        });
        created++;
        continue;
      }
      const { plan } = action;
      const partial = action.completion === 'partial';
      const confirm: ConfirmOperationInput = {
        date: row.date,
        amount: row.amount,
        accountId: row.accountId ?? null,
        allowNegative: row.allowNegative ?? body.allowNegative,
        expectedPaid: String(plan.paid),
        remainder: partial ? (action.nextDate ? 'MOVE' : 'KEEP') : 'FINISH',
        ...(action.nextDate ? { nextDate: action.nextDate } : {}),
      };
      await confirmPlanPayment(tx, portfolioId, userId, plan.id, confirm);
      confirmed++;
    }
    ctx.declareAudit({
      category: 'exchange',
      action: 'operations.import',
      metadata: { count: selected.length, confirmed },
    });
    await notifySystem(tx, userId, { type: 'importFinished', id: token });
    return { created, confirmed };
  }

  @Post('exchange/export')
  @ReadsPlan()
  async exportRows(@Headers('cookie') cookie: string, @Body() body: ExportInput) {
    const { userId } = await this.access.require(cookie);
    const from = body.from,
      to = body.to;
    const portfolios = uniqueIds(body.portfolios),
      accounts = uniqueIds(body.accounts ?? []),
      categories = uniqueIds(body.categories ?? []);
    const scope = await this.db.$transaction(
      (tx) =>
        tx.portfolio.findMany({
          where: { ...accessible(userId), id: { in: portfolios } },
          select: {
            id: true,
            name: true,
            types: { select: { accounts: { select: { id: true, name: true, currency: true, fx: true } } } },
            categories: { select: { id: true, name: true } },
            operations: { ...operationQuery, orderBy: { position: 'asc' } },
          },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    if (scope.length !== portfolios.length) throw new NotFoundException();
    const rows = [];
    for (const p of scope) {
      const valuations = new Map(
        p.types.flatMap((type) =>
          type.accounts.flatMap((a) =>
            a.fx
              ? fxSchema
                  .transform((book) => [
                    ...book.entries,
                    ...(book.plans ?? []).map((plan) => ({
                      ...plan,
                      minor: plan.kind === 'EXPENSE' ? '-' + plan.minor : plan.minor,
                    })),
                  ])
                  .parse(a.fx)
                  .map(
                    ({ id, minor, micros, rateDate }) =>
                      [id, { currency: a.currency, minor, micros, rateDate }] as const,
                  )
              : [],
          ),
        ),
      );
      const names = new Map(p.types.flatMap((t) => t.accounts.map((a) => [a.id, a.name] as const)));
      const labels = new Map(p.categories.map((c) => [c.id, c.name]));
      const byId = new Map(p.operations.map((o) => [o.id, o]));
      for (const op of p.operations) {
        const { outstanding } = progressOf(op);
        const events: {
          date: ReturnType<typeof toDateOnly>;
          accountId: string | null;
          amount: ReturnType<typeof kopeks>;
          actual: boolean;
        }[] = op.payments.map((e) => ({
          date: toDateOnly(e.date),
          accountId: e.accountId,
          amount: kopeks(e.amount),
          actual: true,
        }));
        if (outstanding)
          events.push({ date: toDateOnly(op.due), accountId: op.accountId, amount: outstanding, actual: false });
        const source = op.sourceId ? (byId.get(op.sourceId) ?? op) : op;
        for (const e of events) {
          if (
            e.date < from ||
            e.date > to ||
            (accounts.length && (!e.accountId || !accounts.includes(e.accountId)))
          )
            continue;
          const values = allocate(
            e.amount,
            source.splits.map((s) => kopeks(s.amount)),
          );
          const parts = values.length
            ? source.splits.map((s, i) => ({ id: s.categoryId, value: values[i] }))
            : [{ id: source.categoryId, value: e.amount }];
          for (const part of parts) {
            const partValue = part.value;
            if (!partValue || (categories.length && (!part.id || !categories.includes(part.id)))) continue;
            rows.push({
              ...(valuations.has(op.id) ? { valuation: valuations.get(op.id) } : {}),
              date: e.date,
              amount: String(signed(op.kind, partValue)),
              kind: op.kind,
              name: op.name,
              actual: e.actual,
              portfolio: p.name,
              account: names.get(e.accountId ?? '') ?? '',
              category: labels.get(part.id ?? '') ?? '',
              tags: op.tags,
              comment: op.comment,
              transfer: op.transfer,
              operationId: op.id,
              group: op.group,
              portfolioId: p.id,
              accountId: e.accountId,
              categoryId: part.id,
            });
          }
        }
      }
    }
    await this.db.$transaction((tx) => notifySystem(tx, userId, { type: 'exportReady', id: randomUUID() }));
    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }
}
