import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Access, AuthGuard, tokenHash } from './access.js';
import { clearPayerAssignments } from './payment-assignments.js';
import { join } from './portfolio-access.js';
import { notifyOwnershipTransfer } from './portfolio-notifications.js';
import {
  Portfolio,
  PortfolioTransaction,
  PortfolioWrite,
  type TransactionRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import type { AcceptInput, InvitationInput, MemberInput } from '@mintyflow/contracts';

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class SharingController {
  constructor(private readonly access: Access) {}

  @Post(':id/invitations')
  @PortfolioWrite('owner')
  async invite(@Portfolio() ctx: WritePortfolioRequest, @Body() body: InvitationInput) {
    const { tx, portfolioId } = ctx;
    const role = body.role;
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 86400000);
    await tx.invitation.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await tx.invitation.create({ data: { tokenHash: tokenHash(token), portfolioId, role, expiresAt } });
    ctx.declareAudit({ category: 'sharing', action: 'invitation.create', metadata: { role } });
    return { token, expiresAt };
  }

  @Post(':id/revoke-invitations')
  @HttpCode(204)
  @PortfolioWrite('owner')
  async cancel(@Portfolio() ctx: WritePortfolioRequest) {
    await ctx.tx.invitation.deleteMany({ where: { portfolioId: ctx.portfolioId } });
    ctx.declareAudit({ category: 'sharing', action: 'invitation.revoke' });
  }

  @Post('accept')
  @PortfolioTransaction()
  async accept(@Portfolio() ctx: TransactionRequest, @Body() body: AcceptInput) {
    const result = await join(ctx.tx, ctx.userId, body.token);
    ctx.declareAudit({
      category: 'sharing',
      action: 'invitation.accept',
      metadata: { portfolioId: result.portfolioId },
    });
    return result;
  }

  @Post(':id/members/:member')
  @HttpCode(204)
  @PortfolioWrite('owner')
  async change(
    @Portfolio() ctx: WritePortfolioRequest,
    @Headers('cookie') cookie: string,
    @Param('member', ParseUUIDPipe) member: string,
    @Body() body: MemberInput,
  ) {
    const { tx, portfolioId, userId } = ctx;
    const action = body.action;
    if (action === 'TRANSFER') await this.access.confirm(cookie, body);
    ctx.declareAudit({ category: 'sharing', action: 'member.change', metadata: { member, action } });
    const where = { portfolioId, userId: member };
    if (action === 'MANAGER' || action === 'VIEWER') {
      const result = await tx.membership.updateMany({ where, data: { role: action } });
      if (!result.count) throw new NotFoundException();
      if (action === 'VIEWER') await clearPayerAssignments(tx, portfolioId, member);
      return;
    }
    if (action !== 'TRANSFER' && action !== 'REVOKE') throw new BadRequestException();
    if (!(await tx.membership.deleteMany({ where })).count) throw new NotFoundException();
    if (action === 'REVOKE') {
      await clearPayerAssignments(tx, portfolioId, member);
      await tx.telegramDelivery.deleteMany({
        where: { userId: member, portfolioId, status: { not: 'SENT' } },
      });
    }
    if (action === 'TRANSFER') {
      const portfolio = await tx.portfolio.findUniqueOrThrow({
        where: { id: portfolioId },
        select: { name: true },
      });
      await tx.portfolio.update({ where: { id: portfolioId }, data: { ownerId: member } });
      await tx.membership.create({ data: { portfolioId, userId, role: 'MANAGER' } });
      await tx.invitation.deleteMany({ where: { portfolioId } });
      await notifyOwnershipTransfer(tx, {
        portfolioId,
        portfolioName: portfolio.name,
        actorId: userId,
        recipientId: member,
      });
    }
  }

  @Post(':id/leave')
  @HttpCode(204)
  @PortfolioWrite('any')
  async leave(@Portfolio() ctx: WritePortfolioRequest) {
    if (ctx.role === 'OWNER') throw new ForbiddenException();
    await ctx.tx.membership.deleteMany({ where: { portfolioId: ctx.portfolioId, userId: ctx.userId } });
    await clearPayerAssignments(ctx.tx, ctx.portfolioId, ctx.userId);
    await ctx.tx.telegramDelivery.deleteMany({
      where: { userId: ctx.userId, portfolioId: ctx.portfolioId, status: { not: 'SENT' } },
    });
    ctx.declareAudit({ category: 'sharing', action: 'member.leave' });
  }
}
