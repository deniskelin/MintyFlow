import { forgetPortfolio, notifyMember, removeInvitations } from './membership-notifications.js';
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
import { consumeInvitation, join } from './portfolio-access.js';
import { notifyOwnershipTransfer } from './portfolio-notifications.js';
import {
  Portfolio,
  PortfolioTransaction,
  PortfolioWrite,
  type TransactionRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import type { AcceptInput, InvitationInput, InvitationReply, MemberInput } from '@mintyflow/contracts';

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
    const recipientId = body.recipientId;
    if (recipientId) {
      if (
        recipientId === ctx.userId ||
        !(await tx.user.count({ where: { id: recipientId, status: 'ACTIVE', kind: 'USER' } })) ||
        (await tx.membership.count({ where: { portfolioId, userId: recipientId } }))
      )
        throw new NotFoundException();
      await removeInvitations(tx, { portfolioId, recipientId });
    }
    const invite = await tx.invitation.create({
      data: { tokenHash: tokenHash(token), portfolioId, role, expiresAt, recipientId: recipientId ?? null },
    });
    if (recipientId) await notifyMember(tx, recipientId, { type: 'invitation', id: invite.id, expiresAt });
    ctx.declareAudit({ category: 'sharing', action: 'invitation.create', metadata: { role } });
    return { token, expiresAt };
  }

  @Post(':id/revoke-invitations')
  @HttpCode(204)
  @PortfolioWrite('owner')
  async cancel(@Portfolio() ctx: WritePortfolioRequest) {
    await removeInvitations(ctx.tx, { portfolioId: ctx.portfolioId });
    ctx.declareAudit({ category: 'sharing', action: 'invitation.revoke' });
  }

  @Post('invitations/reply')
  @PortfolioTransaction()
  async reply(@Portfolio() ctx: TransactionRequest, @Body() body: InvitationReply) {
    const key = { invitationId: body.invitationId };
    if (body.decision === 'decline') {
      await consumeInvitation(ctx.tx, ctx.userId, key);
      ctx.declareAudit({ category: 'sharing', action: 'invitation.decline' });
      return { ok: true };
    }
    const result = await join(ctx.tx, ctx.userId, key);
    ctx.declareAudit({
      category: 'sharing',
      action: 'invitation.accept',
      metadata: { portfolioId: result.portfolioId },
    });
    return result;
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
      const current = await tx.membership.findUnique({ where: { portfolioId_userId: where } });
      if (!current) throw new NotFoundException();
      if (current.role === action) return;
      await tx.membership.update({ where: { portfolioId_userId: where }, data: { role: action } });
      await notifyMember(tx, member, { portfolioId, type: 'roleChanged' });
      if (action === 'VIEWER') await clearPayerAssignments(tx, portfolioId, member);
      return;
    }
    if (action !== 'TRANSFER' && action !== 'REVOKE') throw new BadRequestException();
    if (!(await tx.membership.deleteMany({ where })).count) throw new NotFoundException();
    if (action === 'REVOKE') {
      await clearPayerAssignments(tx, portfolioId, member);
      await forgetPortfolio(tx, portfolioId, member);
      await notifyMember(tx, member, { type: 'accessRevoked' });
    }
    if (action === 'TRANSFER') {
      const portfolio = await tx.portfolio.findUniqueOrThrow({
        where: { id: portfolioId },
        select: { name: true },
      });
      await tx.portfolio.update({ where: { id: portfolioId }, data: { ownerId: member } });
      await tx.membership.create({ data: { portfolioId, userId, role: 'MANAGER' } });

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
    await forgetPortfolio(ctx.tx, ctx.portfolioId, ctx.userId);
    ctx.declareAudit({ category: 'sharing', action: 'member.leave' });
  }
}
