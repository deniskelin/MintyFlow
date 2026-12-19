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
import { Access, AuthGuard, field, tokenHash } from './access.js';
import { Database } from './database.js';
import { join, owner, permission } from './portfolio-access.js';
import { writePortfolios } from './plan.js';

@Controller('api/portfolios')
@UseGuards(AuthGuard)
export class SharingController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Post(':id/invitations')
  async invite(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) portfolioId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.access.require(cookie);
    const role = field(body, 'role');
    if (role !== 'VIEWER' && role !== 'MANAGER') throw new BadRequestException();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 86400000);
    await writePortfolios(
      this.db,
      async (tx) => {
        await owner(tx, portfolioId, userId);
        await tx.invitation.deleteMany({ where: { expiresAt: { lte: new Date() } } });
        await tx.invitation.create({ data: { tokenHash: tokenHash(token), portfolioId, role, expiresAt } });
      },
      {
        actorId: userId,
        category: 'sharing',
        action: 'invitation.create',
        metadata: { role },
      },
    );
    return { token, expiresAt };
  }

  @Post(':id/revoke-invitations')
  @HttpCode(204)
  async cancel(@Headers('cookie') cookie: string, @Param('id', ParseUUIDPipe) portfolioId: string) {
    const { userId } = await this.access.require(cookie);
    await writePortfolios(
      this.db,
      async (tx) => {
        await owner(tx, portfolioId, userId);
        await tx.invitation.deleteMany({ where: { portfolioId } });
      },
      { actorId: userId, category: 'sharing', action: 'invitation.revoke' },
    );
  }

  @Post('accept')
  async accept(@Headers('cookie') cookie: string, @Body() body: unknown) {
    const { userId } = await this.access.require(cookie);
    return writePortfolios(this.db, (tx) => join(tx, userId, field(body, 'token')), {
      actorId: userId,
      category: 'sharing',
      action: 'invitation.accept',
      metadata: (result) => ({ portfolioId: result.portfolioId }),
    });
  }

  @Post(':id/members/:member')
  @HttpCode(204)
  async change(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) portfolioId: string,
    @Param('member', ParseUUIDPipe) member: string,
    @Body() body: unknown,
  ) {
    const action = field(body, 'action');
    const { userId } =
      action === 'TRANSFER' ? await this.access.confirm(cookie, body) : await this.access.require(cookie);
    await writePortfolios(
      this.db,
      async (tx) => {
        await owner(tx, portfolioId, userId);
        const where = { portfolioId, userId: member };
        if (action === 'MANAGER' || action === 'VIEWER') {
          const result = await tx.membership.updateMany({ where, data: { role: action } });
          if (!result.count) throw new NotFoundException();
          return;
        }
        if (action !== 'TRANSFER' && action !== 'REVOKE') throw new BadRequestException();
        if (!(await tx.membership.deleteMany({ where })).count) throw new NotFoundException();
        if (action === 'TRANSFER') {
          await tx.portfolio.update({ where: { id: portfolioId }, data: { ownerId: member } });
          await tx.membership.create({ data: { portfolioId, userId, role: 'MANAGER' } });
          await tx.invitation.deleteMany({ where: { portfolioId } });
        }
      },
      {
        actorId: userId,
        category: 'sharing',
        action: 'member.change',
        metadata: { member, action },
      },
    );
  }

  @Post(':id/leave')
  @HttpCode(204)
  async leave(@Headers('cookie') cookie: string, @Param('id', ParseUUIDPipe) portfolioId: string) {
    const { userId } = await this.access.require(cookie);
    await writePortfolios(
      this.db,
      async (tx) => {
        if ((await permission(tx, portfolioId, userId)) === 'OWNER') throw new ForbiddenException();
        await tx.membership.deleteMany({ where: { portfolioId, userId } });
      },
      { actorId: userId, category: 'sharing', action: 'member.leave' },
    );
  }
}
