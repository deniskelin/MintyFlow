import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { BankInput } from '@mintyflow/contracts';
import { AuthGuard } from './access.js';
import { Prisma } from './generated/prisma/client.js';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';

export function bankNameOf(value: unknown) {
  if (typeof value !== 'string') throw new BadRequestException();
  const name = value.normalize().trim().replace(/\s+/gu, ' ');
  if (!name || name.length > 80 || /\p{Cc}/u.test(name)) throw new BadRequestException();
  return name;
}

@Controller('api/portfolios/:portfolioId')
@UseGuards(AuthGuard)
export class BanksController {
  @Post('banks')
  @HttpCode(200)
  @PortfolioWrite()
  async create(@Portfolio() ctx: WritePortfolioRequest, @Body() body: BankInput) {
    const { tx, portfolioId } = ctx;
    const name = bankNameOf(body?.name);
    try {
      const bank = await tx.bank.create({
        data: { portfolioId, name, normalized: name.toLowerCase() },
        select: { id: true },
      });
      ctx.declareAudit({ category: 'accounts', action: 'bank.create', entityId: bank.id });
      return bank;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException();
      throw error;
    }
  }

  @Post('banks/:id')
  @HttpCode(204)
  @PortfolioWrite()
  async update(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BankInput,
  ) {
    const name = bankNameOf(body?.name);
    try {
      const result = await ctx.tx.bank.updateMany({
        where: { id, portfolioId: ctx.portfolioId },
        data: { name, normalized: name.toLowerCase() },
      });
      if (!result.count) throw new NotFoundException();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException();
      throw error;
    }
    ctx.declareAudit({ category: 'accounts', action: 'bank.update', entityId: id });
  }

  @Post('banks/:id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async remove(@Portfolio() ctx: WritePortfolioRequest, @Param('id', ParseUUIDPipe) id: string) {
    const result = await ctx.tx.bank.deleteMany({ where: { id, portfolioId: ctx.portfolioId } });
    if (!result.count) throw new NotFoundException();
    ctx.declareAudit({ category: 'accounts', action: 'bank.remove', entityId: id });
  }
}
