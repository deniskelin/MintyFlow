import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { kopeks, toDateOnly, type Envelope as CoreEnvelope } from '@mintyflow/core';
import { envelopeSaveInputSchema, type Envelope } from '@mintyflow/contracts';
import { Access, AuthGuard } from './access.js';
import { audit } from './audit.js';
import { Database } from './database.js';
import { writable } from './portfolio-access.js';
import type { Prisma } from './generated/prisma/client.js';

export const envelopeSelect = {
  id: true,
  portfolioId: true,
  categoryId: true,
  month: true,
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

export function coreEnvelopes(
  rows: readonly { id: string; categoryId: string; month: string; amount: bigint }[],
): CoreEnvelope[] {
  return rows.map((row) => ({
    id: row.id,
    categoryId: row.categoryId,
    ...monthRange(row.month),
    amount: kopeks(row.amount),
  }));
}

@Controller('api/portfolios/:portfolioId/envelopes')
@UseGuards(AuthGuard)
export class EnvelopesController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Post()
  async save(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Body() body: unknown,
  ): Promise<Envelope> {
    const { userId } = await this.access.require(cookie);
    const parsed = envelopeSaveInputSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const { categoryId, month } = parsed.data;
    const amount = BigInt(parsed.data.amount);
    return this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, userId);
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
            data: { amount },
            select: envelopeSelect,
          })
        : await tx.budgetEnvelope.create({
            data: { portfolioId, categoryId, month, amount },
            select: envelopeSelect,
          });
      await audit(tx, {
        actorId: userId,
        category: 'portfolio',
        action: existing ? 'envelope.update' : 'envelope.create',
        portfolioIds: [portfolioId],
        entityId: row.id,
        metadata: { month },
      });
      return presentEnvelope(row);
    });
  }

  @Post(':id/remove')
  @HttpCode(204)
  async remove(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) portfolioId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    const { userId } = await this.access.require(cookie);
    await this.db.$transaction(async (tx) => {
      await writable(tx, portfolioId, userId);
      const result = await tx.budgetEnvelope.deleteMany({ where: { id, portfolioId } });
      if (!result.count) throw new NotFoundException();
      await audit(tx, {
        actorId: userId,
        category: 'portfolio',
        action: 'envelope.remove',
        portfolioIds: [portfolioId],
        entityId: id,
      });
    });
  }
}
