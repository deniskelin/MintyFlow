import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AdminRoleInput } from '@mintyflow/contracts';
import { Access, AuthGuard } from './access.js';
import { Database } from './database.js';
import { LAST_ADMIN_MESSAGE } from './danger.js';

@Controller('api/auth/admin')
@UseGuards(AuthGuard)
export class LegacyAdminController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get('users')
  async users(@Headers('cookie') cookie: string) {
    const { user } = await this.access.require(cookie);
    if (!user.isAdmin) throw new ForbiddenException();
    const users = await this.db.user.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        email: true,
        isAdmin: true,
        telegramAccount: { select: { username: true } },
      },
    });
    return {
      users: users.map((item) => ({
        id: item.id,
        email: item.email,
        telegramUsername: item.telegramAccount?.username ?? null,
        isAdmin: item.isAdmin,
      })),
      requiresPassword: !!user.passwordHash,
      totp: !!user.totpSecret,
    };
  }

  @Post('users/:id/role')
  @HttpCode(204)
  async role(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdminRoleInput,
  ) {
    const session = await this.access.confirm(cookie, body);
    await this.db.$transaction(async (tx) => {
      const admins = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE "isAdmin" = true AND "status" = 'ACTIVE' ORDER BY id FOR UPDATE
      `;
      if (!admins.some((admin) => admin.id === session.userId)) throw new ForbiddenException();
      const [target] = await tx.$queryRaw<{ id: string; isAdmin: boolean; status: string }[]>`
        SELECT id, "isAdmin", "status"::text FROM "User" WHERE id = ${id}::uuid FOR UPDATE
      `;
      if (!target) throw new NotFoundException();
      if (body.isAdmin && target.status === 'BLOCKED')
        throw new ConflictException('Нельзя назначить администратором заблокированного пользователя.');
      if (target.isAdmin === body.isAdmin) return;
      if (!body.isAdmin && target.isAdmin && target.status === 'ACTIVE' && admins.length <= 1)
        throw new ConflictException(LAST_ADMIN_MESSAGE);
      await tx.user.update({ where: { id }, data: { isAdmin: body.isAdmin } });
    });
  }
}
