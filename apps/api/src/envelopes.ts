import {
  Body,
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { kopeks, toDateOnly, type Envelope as CoreEnvelope } from '@mintyflow/core';
import type { Envelope, EnvelopeBatch, EnvelopeSaveInput } from '@mintyflow/contracts';
import { AuthGuard } from './access.js';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import type { Prisma } from './generated/prisma/client.js';

export const envelopeSelect = {
  id: true,
  portfolioId: true,
  categoryId: true,
  month: true,
  rollover: true,
  cap: true,
  amount: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BudgetEnvelopeSelect;

type EnvelopeRow = Prisma.BudgetEnvelopeGetPayload<{ select: typeof envelopeSelect }>;

export function presentEnvelope(row: EnvelopeRow): Envelope {
  return {
    id: row.id,
    portfolioId: row.portfolioId,
    categoryId: row.categoryId,
    month: row.month,
    rollover: row.rollover,
    cap: row.cap?.toString() ?? null,
    amount: row.amount.toString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function monthRange(month: string) {
  const [year = 0, value = 0] = month.split('-').map(Number);
  return {
    from: toDateOnly(month + '-01'),
    to: toDateOnly(new Date(Date.UTC(year, value, 0)).toISOString().slice(0, 10)),
  };
}

export function coreEnvelopes(rows: readonly EnvelopeRow[]): CoreEnvelope[] {
  return rows.map((row) => ({
    id: row.id,
    categoryId: row.categoryId,
    ...monthRange(row.month),
    rollover: row.rollover,
    cap: row.cap ? kopeks(row.cap) : undefined,
    amount: kopeks(row.amount),
  }));
}

@Controller('api/portfolios/:portfolioId/envelopes')
@UseGuards(AuthGuard)
export class EnvelopesController {
  @Post('batch')
  @HttpCode(204)
  @PortfolioWrite()
  async batch(@Portfolio() ctx: WritePortfolioRequest, @Body() body: EnvelopeBatch): Promise<void> {
    const { tx, portfolioId } = ctx;
    const { entries, month } = body;
    const count = await tx.category.count({
      where: { portfolioId, archived: false, id: { in: entries.map((entry) => entry.categoryId) } },
    });
    if (count !== entries.length) throw new NotFoundException();
    if (body.template) {
      await tx.portfolio.update({ where: { id: portfolioId }, data: { envelopeTemplate: entries } });
    } else {
      for (const entry of entries) {
        const key = { portfolioId, categoryId: entry.categoryId, month };
        const amount = BigInt(entry.amount);
        await tx.budgetEnvelope.upsert({
          where: { portfolioId_categoryId_month: key },
          create: { ...key, amount },
          update: { amount },
        });
      }
    }
    ctx.declareAudit({
      category: 'portfolio',
      action: 'envelope.update',
      entityId: portfolioId,
      metadata: { month },
    });
  }

  @Post()
  @PortfolioWrite()
  async save(@Portfolio() ctx: WritePortfolioRequest, @Body() body: EnvelopeSaveInput): Promise<Envelope> {
    const { tx, portfolioId } = ctx;
    const { categoryId, month } = body;
    const settings = {
      amount: BigInt(body.amount),
      rollover: body.rollover ?? 'RETURN',
      cap: body.cap ? BigInt(body.cap) : null,
    };
    const category = await tx.category.findFirst({
      where: { id: categoryId, portfolioId, archived: false },
      select: { id: true },
    });
    if (!category) throw new NotFoundException();
    const existing = await tx.budgetEnvelope.findUnique({
      where: { portfolioId_categoryId_month: { portfolioId, categoryId, month } },
      select: { id: true },
    });
    const row = existing
      ? await tx.budgetEnvelope.update({
          where: { id: existing.id },
          data: settings,
          select: envelopeSelect,
        })
      : await tx.budgetEnvelope.create({
          data: { portfolioId, categoryId, month, ...settings },
          select: envelopeSelect,
        });
    const result = presentEnvelope(row);
    ctx.declareAudit({
      category: 'portfolio',
      action: existing ? 'envelope.update' : 'envelope.create',
      entityId: result.id,
      metadata: { month },
    });
    return result;
  }

  @Post(':id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async remove(@Portfolio() ctx: WritePortfolioRequest, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const { tx, portfolioId } = ctx;
    const result = await tx.budgetEnvelope.deleteMany({ where: { id, portfolioId } });
    if (!result.count) throw new NotFoundException();
    ctx.declareAudit({ category: 'portfolio', action: 'envelope.remove', entityId: id });
  }
}
