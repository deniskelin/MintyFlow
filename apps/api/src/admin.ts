import { auditSecurity } from './security-notifications.js';
import { syncTelegram } from './telegram-preferences.js';
import {
  BadRequestException,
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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { auditActionLabels, auditCategoryLabels } from '@mintyflow/contracts';
import type { AdminBlockInput, AdminRoleChangeInput, AdminRegistrationInput } from '@mintyflow/contracts';
import { Access, AuthGuard, clearedDeviceTrust, field, tokenHash } from './access.js';
import { lockActiveAdmins } from './admin-lock.js';
import { audit, auditDeviceSelect, auditDeviceView, auditView, clientOf } from './audit.js';
import { auditRangeFromBounds, auditTimezone, startOfLocalDay, startOfNextLocalDay } from './audit-time.js';
import { Database } from './database.js';
import { dateOnly } from './accounts.js';
import { clearPayerEverywhere } from './payment-assignments.js';
import { Prisma, type BotState } from './generated/prisma/client.js';

const categories = [
  'auth',
  'security',
  'admin',
  'profile',
  'portfolio',
  'accounts',
  'sharing',
  'operations',
  'series',
  'credit',
  'calendar',
  'exchange',
  'telegram',
  'data',
] as const;
const statusFilter = ['ALL', 'ACTIVE', 'BLOCKED'] as const;
const roleFilter = ['ALL', 'ADMIN', 'USER'] as const;
const telegramFilter = ['ALL', 'LINKED', 'UNLINKED'] as const;
const botStates = ['UNKNOWN', 'OK', 'BLOCKED', 'FAILED'] as const satisfies readonly BotState[];
const botFilter = ['ALL', ...botStates] as const;

function choice<T extends string>(value: unknown, choices: readonly T[], fallback: T): T {
  if (value === undefined || value === '') return fallback;
  if (typeof value === 'string') {
    const match = choices.find((item) => item === value);
    if (match !== undefined) return match;
  }
  throw new BadRequestException();
}

function pagination(page?: string, limit?: string) {
  const p = page === undefined ? 1 : Number(page);
  const l = limit === undefined ? 50 : Number(limit);
  if (!Number.isInteger(p) || p < 1 || p > 100000 || !Number.isInteger(l) || l < 1 || l > 100)
    throw new BadRequestException();
  return { page: p, limit: l };
}

function dateRange(from: string | undefined, to: string | undefined, timezone: string) {
  const result: { gte?: Date; lt?: Date } = {};
  if (from) {
    dateOnly(from);
    result.gte = startOfLocalDay(from, timezone);
  }
  if (to) {
    dateOnly(to);
    result.lt = startOfNextLocalDay(to, timezone);
  }
  if (from && to && from > to) throw new BadRequestException();
  return result;
}

function auditList(value?: string) {
  if (!value) return [];
  return [
    ...new Set(
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

function auditMatch(value: string | undefined): 'any' | 'all' {
  if (!value) return 'any';
  if (value === 'any' || value === 'all') return value;
  throw new BadRequestException();
}

function auditGroup(
  values: string[],
  match: 'any' | 'all',
  clause: (value: string) => Prisma.AuditEventWhereInput,
): Prisma.AuditEventWhereInput | null {
  if (!values.length) return null;
  const clauses = values.map(clause);
  if (clauses.length === 1) return clauses[0]!;
  return match === 'all' ? { AND: clauses } : { OR: clauses };
}

function auditDeviceClause(value: string): Prisma.AuditEventWhereInput {
  if (value === 'none') return { deviceId: null };
  if (value === 'forgotten') return { device: { is: { forgottenAt: { not: null } } } };
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) throw new BadRequestException();
  return { deviceId: value.toLowerCase() };
}

function auditCategoryClause(value: string): Prisma.AuditEventWhereInput {
  if (!categories.some((item) => item === value)) throw new BadRequestException();
  return { category: value };
}

function auditPortfolioClause(value: string): Prisma.AuditEventWhereInput {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) throw new BadRequestException();
  return { portfolioIds: { has: value.toLowerCase() } };
}

function auditResultClause(value: string): Prisma.AuditEventWhereInput {
  if (value !== 'SUCCESS' && value !== 'FAILED' && value !== 'DENIED') throw new BadRequestException();
  return { result: value };
}

function auditSearchFilter(q: string): Prisma.AuditEventWhereInput | null {
  if (!q) return null;
  if (q.length > 200) throw new BadRequestException();
  const needle = q.toLocaleLowerCase('ru-RU');
  const actions = Object.entries(auditActionLabels)
    .filter(([, label]) => label.toLocaleLowerCase('ru-RU').includes(needle))
    .map(([action]) => action);
  const categories = Object.entries(auditCategoryLabels)
    .filter(([, label]) => label.toLocaleLowerCase('ru-RU').includes(needle))
    .map(([category]) => category);
  const clauses: Prisma.AuditEventWhereInput[] = [
    ...(actions.length ? [{ action: { in: actions } }] : []),
    ...(categories.length ? [{ category: { in: categories } }] : []),
    { action: { contains: q, mode: 'insensitive' } },
    { category: { contains: q, mode: 'insensitive' } },
    { entityId: { contains: q, mode: 'insensitive' } },
    { ip: { contains: q, mode: 'insensitive' } },
    { userAgent: { contains: q, mode: 'insensitive' } },
    { device: { is: { name: { contains: q, mode: 'insensitive' } } } },
  ];
  return { OR: clauses };
}

async function auditPage(
  db: Database,
  ownerId: string | null,
  query: Record<string, unknown>,
  options: { timezone: string | null | undefined; ownDeviceOwnerId?: string },
) {
  const timezone = auditTimezone(options.timezone);
  const { page, limit } = pagination(
    typeof query.page === 'string' ? query.page : undefined,
    typeof query.limit === 'string' ? query.limit : undefined,
  );
  const category = typeof query.category === 'string' ? query.category : undefined;
  const portfolio = typeof query.portfolio === 'string' ? query.portfolio : undefined;
  const device = typeof query.device === 'string' ? query.device : undefined;
  const result = typeof query.result === 'string' ? query.result : undefined;
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  const categoryWhere = auditGroup(
    auditList(category),
    auditMatch(typeof query.categoryMatch === 'string' ? query.categoryMatch : undefined),
    auditCategoryClause,
  );
  const portfolioWhere = auditGroup(
    auditList(portfolio),
    auditMatch(typeof query.portfolioMatch === 'string' ? query.portfolioMatch : undefined),
    auditPortfolioClause,
  );
  const resultWhere = auditGroup(
    auditList(result),
    auditMatch(typeof query.resultMatch === 'string' ? query.resultMatch : undefined),
    auditResultClause,
  );
  const deviceWhere = auditGroup(
    auditList(device),
    auditMatch(typeof query.deviceMatch === 'string' ? query.deviceMatch : undefined),
    auditDeviceClause,
  );
  const searchWhere = auditSearchFilter(q);
  const dates = dateRange(
    typeof query.from === 'string' ? query.from : undefined,
    typeof query.to === 'string' ? query.to : undefined,
    timezone,
  );
  const ownerWhere: Prisma.AuditEventWhereInput =
    ownerId === null
      ? {}
      : {
          OR: [{ actorId: ownerId }, { targetUserId: ownerId }],
        };
  const baseWhere: Prisma.AuditEventWhereInput = {
    AND: [
      ownerWhere,
      ...(categoryWhere ? [categoryWhere] : []),
      ...(portfolioWhere ? [portfolioWhere] : []),
      ...(resultWhere ? [resultWhere] : []),
    ],
  };
  const scopeWhere: Prisma.AuditEventWhereInput = {
    AND: [baseWhere, ...(searchWhere ? [searchWhere] : []), ...(deviceWhere ? [deviceWhere] : [])],
  };
  const where: Prisma.AuditEventWhereInput = {
    AND: [scopeWhere, ...(dates.gte || dates.lt ? [{ createdAt: dates }] : [])],
  };
  const [total, events, bounds, fullBounds, deviceGroups] = await Promise.all([
    db.auditEvent.count({ where }),
    db.auditEvent.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
      include: { device: { select: auditDeviceSelect } },
    }),
    db.auditEvent.aggregate({
      where: scopeWhere,
      _min: { createdAt: true },
      _max: { createdAt: true },
    }),
    db.auditEvent.aggregate({
      where: ownerWhere,
      _min: { createdAt: true },
      _max: { createdAt: true },
    }),
    db.auditEvent.groupBy({
      by: ['deviceId'],
      where: { AND: [ownerWhere, { deviceId: { not: null } }] },
    }),
  ]);
  const deviceIds = deviceGroups.flatMap((item) => (item.deviceId ? [item.deviceId] : []));
  const deviceRows = deviceIds.length
    ? await db.device.findMany({
        where: {
          id: { in: deviceIds },
          ...(options.ownDeviceOwnerId ? { userId: options.ownDeviceOwnerId } : {}),
        },
        select: auditDeviceSelect,
      })
    : [];
  deviceRows.sort(
    (a, b) =>
      Number(!!a.forgottenAt) - Number(!!b.forgottenAt) ||
      b.lastSeenAt.getTime() - a.lastSeenAt.getTime() ||
      a.id.localeCompare(b.id),
  );
  return {
    events: events.map(auditView),
    devices: deviceRows.map(auditDeviceView),
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    availableRange: auditRangeFromBounds(bounds._min.createdAt, bounds._max.createdAt, timezone),
    fullRange: auditRangeFromBounds(fullBounds._min.createdAt, fullBounds._max.createdAt, timezone),
  };
}

@Controller('api/audit')
@UseGuards(AuthGuard)
export class AuditController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Get()
  async own(
    @Headers('cookie') cookie: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('category') category?: string,
    @Query('portfolio') portfolio?: string,
    @Query('device') device?: string,
    @Query('result') result?: string,
    @Query('q') q?: string,
    @Query('categoryMatch') categoryMatch?: string,
    @Query('portfolioMatch') portfolioMatch?: string,
    @Query('deviceMatch') deviceMatch?: string,
    @Query('resultMatch') resultMatch?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const { userId, user } = await this.access.require(cookie);
    const [resultPage, portfolios] = await Promise.all([
      auditPage(
        this.db,
        userId,
        {
          page,
          limit,
          category,
          portfolio,
          device,
          result,
          q,
          categoryMatch,
          portfolioMatch,
          deviceMatch,
          resultMatch,
          from,
          to,
        },
        { timezone: user.timezone, ownDeviceOwnerId: userId },
      ),
      this.db.portfolio.findMany({
        where: { OR: [{ ownerId: userId }, { members: { some: { userId } } }], purgeAt: null },
        select: { id: true, name: true, archived: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return { ...resultPage, portfolios };
  }
}

@Controller('api/admin')
@UseGuards(AuthGuard)
export class AdminPanelController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  private async requireAdmin(cookie: string) {
    const session = await this.access.require(cookie);
    if (!session.user.isAdmin) throw new ForbiddenException();
    return session;
  }

  private async confirmAdmin(cookie: string, body: unknown) {
    const session = await this.access.confirm(cookie, body);
    if (!session.user.isAdmin) throw new ForbiddenException();
    return session;
  }

  @Get('audit')
  async globalAudit(@Headers('cookie') cookie: string, @Query() query: Record<string, unknown>) {
    const session = await this.requireAdmin(cookie);
    return auditPage(this.db, null, query, { timezone: session.user.timezone });
  }

  @Get('registration')
  async registrationSettings(@Headers('cookie') cookie: string) {
    const { user } = await this.requireAdmin(cookie);
    const installation = await this.db.installation.findUnique({
      where: { id: 1 },
      select: { registrationOpen: true },
    });
    return {
      registrationOpen: installation?.registrationOpen ?? false,
      requiresPassword: !!user.passwordHash,
      totp: !!user.totpSecret,
    };
  }

  @Get('users')
  async users(
    @Headers('cookie') cookie: string,
    @Query('query') query?: string,
    @Query('status') statusRaw?: string,
    @Query('role') roleRaw?: string,
    @Query('telegram') telegramRaw?: string,
    @Query('botState') botRaw?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const session = await this.requireAdmin(cookie);
    const paging = pagination(page, limit);
    const status = choice(statusRaw, statusFilter, 'ALL');
    const role = choice(roleRaw, roleFilter, 'ALL');
    const telegram = choice(telegramRaw, telegramFilter, 'ALL');
    const botState = choice(botRaw, botFilter, 'ALL');
    const filters: Prisma.UserWhereInput[] = [];
    const text = (query ?? '').trim();
    if (text.length > 100) throw new BadRequestException();
    if (text) {
      const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(text);
      const username = text.replace(/^@/, '');
      filters.push({
        OR: [
          ...(uuid ? [{ id: text }] : []),
          { email: { contains: text, mode: 'insensitive' } },
          {
            telegramAccount: {
              is: {
                OR: [{ telegramId: { contains: text } }, { username: { contains: username, mode: 'insensitive' } }],
              },
            },
          },
        ],
      });
    }
    if (status !== 'ALL') filters.push({ status });
    if (role === 'ADMIN') filters.push({ isAdmin: true });
    if (role === 'USER') filters.push({ isAdmin: false });
    if (telegram === 'LINKED') filters.push({ telegramAccount: { isNot: null } });
    if (telegram === 'UNLINKED') filters.push({ telegramAccount: null });
    if (botState !== 'ALL') filters.push({ telegramAccount: { is: { botState } } });
    const where: Prisma.UserWhereInput = filters.length ? { AND: filters } : {};
    const [total, rows, installation] = await Promise.all([
      this.db.user.count({ where }),
      this.db.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (paging.page - 1) * paging.limit,
        take: paging.limit,
        select: {
          id: true,
          email: true,
          status: true,
          isAdmin: true,
          createdAt: true,
          onboarded: true,
          blockedAt: true,
          blockReason: true,
          telegramAccount: {
            select: {
              telegramId: true,
              chatId: true,
              username: true,
              firstName: true,
              linkedAt: true,
              lastSeenAt: true,
              botState: true,
              lastBotError: true,
              lastBotCheckAt: true,
            },
          },
          telegramSettings: { select: { enabled: true } },
          _count: { select: { owned: true, memberships: true, passkeys: true, backups: true } },
        },
      }),
      this.db.installation.findUnique({ where: { id: 1 }, select: { registrationOpen: true } }),
    ]);
    const ids = rows.map((row) => row.id);
    const [activity, devices, secrets] = ids.length
      ? await Promise.all([
          this.db.auditEvent.groupBy({
            by: ['actorId'],
            where: { actorId: { in: ids } },
            _max: { createdAt: true },
          }),
          this.db.device.groupBy({
            by: ['userId'],
            where: { userId: { in: ids }, forgottenAt: null },
            _max: { lastSeenAt: true },
          }),
          this.db.$queryRaw<{ id: string; hasPassword: boolean; totpEnabled: boolean }[]>`
            SELECT id,
              ("passwordHash" IS NOT NULL) AS "hasPassword",
              ("totpSecret" IS NOT NULL) AS "totpEnabled"
            FROM "User"
            WHERE id = ANY(${ids}::uuid[])
          `,
        ])
      : [[], [], []];
    const lastAudit = new Map(activity.map((item) => [item.actorId, item._max.createdAt]));
    const lastDeviceSeen = new Map(devices.map((item) => [item.userId, item._max.lastSeenAt]));
    const secretFlags = new Map(secrets.map((item) => [item.id, item]));
    return {
      registrationOpen: installation?.registrationOpen ?? false,
      requiresPassword: !!session.user.passwordHash,
      totp: !!session.user.totpSecret,
      users: rows.map((row) => {
        const times = [
          lastAudit.get(row.id),
          lastDeviceSeen.get(row.id),
          row.telegramAccount?.lastSeenAt,
          row.createdAt,
        ].filter((time): time is Date => !!time);
        return {
          id: row.id,
          email: row.email,
          status: row.status,
          isAdmin: row.isAdmin,
          createdAt: row.createdAt,
          blockedAt: row.blockedAt,
          blockReason: row.blockReason,
          hasPassword: secretFlags.get(row.id)?.hasPassword ?? false,
          totpEnabled: secretFlags.get(row.id)?.totpEnabled ?? false,
          passkeys: row._count.passkeys,
          recoveryCodes: row._count.backups,
          portfolios: row._count.owned + row._count.memberships,
          notificationsEnabled: row.telegramSettings?.enabled ?? false,
          lastActivityAt: new Date(Math.max(...times.map((time) => time.getTime()))),
          telegram: row.telegramAccount
            ? {
                linked: true as const,
                ...row.telegramAccount,
                notificationsEnabled: row.telegramSettings?.enabled ?? false,
              }
            : null,
        };
      }),
      page: paging.page,
      limit: paging.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / paging.limit)),
    };
  }

  @Get('users/:id')
  async user(@Headers('cookie') cookie: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.requireAdmin(cookie);
    const user = await this.db.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        status: true,
        isAdmin: true,
        createdAt: true,
        timezone: true,
        onboarded: true,
        blockedAt: true,
        blockedBy: true,
        blockReason: true,
        telegramAccount: true,
        telegramSettings: { select: { enabled: true } },
        reset: { select: { expiresAt: true } },
        _count: { select: { passkeys: true, backups: true } },
      },
    });
    if (!user) throw new NotFoundException();
    const now = new Date();
    const [sessions, trusted, portfolios, secret] = await Promise.all([
      this.db.session.count({ where: { userId: id, expiresAt: { gt: now } } }),
      this.db.device.count({ where: { userId: id, forgottenAt: null, trustedUntil: { gt: now } } }),
      this.db.portfolio.findMany({
        where: { OR: [{ ownerId: id }, { members: { some: { userId: id } } }] },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          ownerId: true,
          archived: true,
          purgeAt: true,
          createdAt: true,
          owner: { select: { id: true, email: true } },
          members: { where: { userId: id }, select: { role: true } },
          _count: { select: { members: true } },
        },
      }),
      this.db.$queryRaw<{ hasPassword: boolean; totpEnabled: boolean }[]>`
        SELECT ("passwordHash" IS NOT NULL) AS "hasPassword",
          ("totpSecret" IS NOT NULL) AS "totpEnabled"
        FROM "User"
        WHERE id = ${id}::uuid
      `,
    ]);
    const secretFlags = secret[0] ?? { hasPassword: false, totpEnabled: false };
    return {
      user: {
        id: user.id,
        email: user.email,
        status: user.status,
        isAdmin: user.isAdmin,
        createdAt: user.createdAt,
        timezone: user.timezone,
        onboarded: user.onboarded,
        blockedAt: user.blockedAt,
        blockedBy: user.blockedBy,
        blockReason: user.blockReason,
        hasPassword: secretFlags.hasPassword,
        totpEnabled: secretFlags.totpEnabled,
        passkeys: user._count.passkeys,
        recoveryCodes: user._count.backups,
        sessions,
        trustedDevices: trusted,
        passwordResetExpiresAt: user.reset?.expiresAt ?? null,
        notificationsEnabled: user.telegramSettings?.enabled ?? false,
        telegramNotificationsEnabled: user.telegramSettings?.enabled ?? false,
      },
      telegram: user.telegramAccount
        ? {
            linked: true as const,
            telegramId: user.telegramAccount.telegramId,
            chatId: user.telegramAccount.chatId,
            username: user.telegramAccount.username,
            firstName: user.telegramAccount.firstName,
            linkedAt: user.telegramAccount.linkedAt,
            lastSeenAt: user.telegramAccount.lastSeenAt,
            botState: user.telegramAccount.botState,
            lastBotError: user.telegramAccount.lastBotError,
            lastBotCheckAt: user.telegramAccount.lastBotCheckAt,
            notificationsEnabled: user.telegramSettings?.enabled ?? false,
          }
        : null,
      portfolios: portfolios.map((portfolio) => ({
        id: portfolio.id,
        name: portfolio.name,
        ownerId: portfolio.ownerId,
        owner: portfolio.owner,
        role: portfolio.ownerId === id ? ('OWNER' as const) : (portfolio.members[0]?.role ?? 'VIEWER'),
        status: portfolio.purgeAt
          ? ('TRASHED' as const)
          : portfolio.archived
            ? ('ARCHIVED' as const)
            : ('ACTIVE' as const),
        purgeAt: portfolio.purgeAt,
        createdAt: portfolio.createdAt,
        members: portfolio._count.members,
      })),
    };
  }

  @Get('users/:id/audit')
  async userAudit(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('category') category?: string,
    @Query('portfolio') portfolio?: string,
    @Query('device') device?: string,
    @Query('result') result?: string,
    @Query('q') q?: string,
    @Query('categoryMatch') categoryMatch?: string,
    @Query('portfolioMatch') portfolioMatch?: string,
    @Query('deviceMatch') deviceMatch?: string,
    @Query('resultMatch') resultMatch?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    await this.requireAdmin(cookie);
    const target = await this.db.user.findUnique({ where: { id }, select: { timezone: true } });
    if (!target) throw new NotFoundException();
    return auditPage(
      this.db,
      id,
      {
        page,
        limit,
        category,
        portfolio,
        device,
        result,
        q,
        categoryMatch,
        portfolioMatch,
        deviceMatch,
        resultMatch,
        from,
        to,
      },
      { timezone: target.timezone },
    );
  }

  @Post('users/:id/block')
  @HttpCode(204)
  async block(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdminBlockInput,
    @Req() req: Request,
  ) {
    const admin = await this.confirmAdmin(cookie, body);
    const rawReason = field(body, 'reason').trim().replace(/\s+/g, ' ');
    if (!rawReason || rawReason.length > 500 || /\p{Cc}/u.test(rawReason))
      throw new BadRequestException('Укажите причину блокировки (до 500 символов).');
    if (id === admin.userId) throw new ConflictException('Нельзя заблокировать себя.');
    const client = clientOf(req);
    await this.db.$transaction(async (tx) => {
      // Блокируем активных администраторов до проверки, чтобы параллельные запросы
      // не могли одновременно снять последних администраторов.
      const activeAdmins = await lockActiveAdmins(tx);
      const target = await tx.user.findUnique({
        where: { id },
        select: { status: true, isAdmin: true },
      });
      if (!target) throw new NotFoundException();
      if (target.status === 'BLOCKED') throw new ConflictException('Пользователь уже заблокирован.');
      if (target.isAdmin && activeAdmins.length <= 1)
        throw new ConflictException('Нельзя заблокировать последнего администратора.');
      const updated = await tx.user.updateMany({
        where: { id, status: 'ACTIVE' },
        data: {
          status: 'BLOCKED',
          blockedAt: new Date(),
          blockedBy: admin.userId,
          blockReason: rawReason,
        },
      });
      if (!updated.count) throw new ConflictException('Пользователь уже заблокирован.');
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.device.updateMany({ where: { userId: id }, data: clearedDeviceTrust() });
      await tx.passwordReset.deleteMany({ where: { userId: id } });
      await tx.telegramLinkToken.deleteMany({ where: { userId: id } });
      await tx.telegramLoginRequest.deleteMany({ where: { userId: id } });
      await tx.telegramDelivery.deleteMany({ where: { userId: id, status: { in: ['PENDING', 'RESERVED'] } } });
      await clearPayerEverywhere(tx, id);
      await auditSecurity(tx, {
        actorId: admin.userId,
        targetUserId: id,
        category: 'admin',
        action: 'admin.user.block',
        metadata: { reason: rawReason },
        client,
      });
    });
  }

  @Post('users/:id/unblock')
  @HttpCode(204)
  async unblock(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const admin = await this.confirmAdmin(cookie, body);
    const target = await this.db.user.findUnique({ where: { id }, select: { status: true } });
    if (!target) throw new NotFoundException();
    if (target.status !== 'BLOCKED') throw new ConflictException('Пользователь не заблокирован.');
    await this.db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id, status: 'BLOCKED' },
        data: { status: 'ACTIVE', blockedAt: null, blockedBy: null, blockReason: null },
      });
      if (!updated.count) throw new ConflictException('Пользователь уже разблокирован.');
      await auditSecurity(tx, {
        actorId: admin.userId,
        targetUserId: id,
        category: 'admin',
        action: 'admin.user.unblock',
        client: clientOf(req),
      });
    });
  }

  @Post('users/:id/revoke-sessions')
  @HttpCode(204)
  async revokeSessions(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const admin = await this.confirmAdmin(cookie, body);
    const target = await this.db.user.findUnique({ where: { id }, select: { id: true } });
    if (!target) throw new NotFoundException();
    await this.db.$transaction(async (tx) => {
      const cleared = await tx.session.deleteMany({ where: { userId: id } });
      await tx.device.updateMany({ where: { userId: id }, data: clearedDeviceTrust() });
      await auditSecurity(
        tx,
        {
          actorId: admin.userId,
          targetUserId: id,
          category: 'admin',
          action: 'admin.user.revoke_sessions',
          metadata: { count: cleared.count },
          client: clientOf(req),
        },
        cleared.count > 0,
      );
    });
  }

  @Post('users/:id/reset-password')
  @HttpCode(200)
  async resetPassword(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const admin = await this.confirmAdmin(cookie, body);
    const user = await this.db.user.findUnique({
      where: { id },
      select: { email: true, status: true },
    });
    if (!user) throw new NotFoundException();
    if (!user.email) throw new ConflictException('У пользователя нет email — сброс пароля недоступен.');
    if (user.status === 'BLOCKED') throw new ConflictException('Сначала разблокируйте пользователя.');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 900_000);
    const data = { tokenHash: tokenHash(token), expiresAt };
    await this.db.$transaction(async (tx) => {
      await tx.passwordReset.upsert({
        where: { userId: id },
        create: { userId: id, ...data },
        update: data,
      });
      await auditSecurity(tx, {
        actorId: admin.userId,
        targetUserId: id,
        category: 'admin',
        action: 'admin.user.password_reset',
        metadata: { expiresAt: expiresAt.toISOString() },
        client: clientOf(req),
      });
    });
    return { token, expiresAt };
  }

  @Post('users/:id/unlink-telegram')
  @HttpCode(204)
  async unlinkTelegram(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const admin = await this.confirmAdmin(cookie, body);
    const user = await this.db.user.findUnique({
      where: { id },
      select: {
        id: true,
        passwordHash: true,
        telegramAccount: { select: { telegramId: true, username: true } },
        telegramSettings: { select: { enabled: true } },
      },
    });
    if (!user) throw new NotFoundException();
    if (!user.telegramAccount) throw new ConflictException('Telegram не привязан.');
    if (!user.passwordHash)
      throw new ConflictException('Сначала пользователь должен задать email и пароль — иначе он потеряет доступ.');
    const telegramId = user.telegramAccount.telegramId;
    await this.db.$transaction(async (tx) => {
      const removed = await tx.telegramAccount.deleteMany({ where: { userId: id } });
      await tx.telegramDelivery.deleteMany({ where: { userId: id } });
      await syncTelegram(tx, id, 'reset');
      await tx.telegramSnooze.deleteMany({ where: { userId: id } });
      await tx.telegramLinkToken.deleteMany({ where: { userId: id } });
      await tx.telegramLoginRequest.deleteMany({ where: { userId: id } });
      await tx.telegramSettings.deleteMany({ where: { userId: id } });
      await auditSecurity(
        tx,
        {
          actorId: admin.userId,
          targetUserId: id,
          category: 'admin',
          action: 'admin.user.unlink_telegram',
          metadata: { telegramId },
          client: clientOf(req),
        },
        removed.count > 0,
      );
    });
  }

  @Post('users/:id/test-telegram')
  @HttpCode(202)
  async testTelegram(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const admin = await this.confirmAdmin(cookie, body);
    const user = await this.db.user.findUnique({
      where: { id },
      select: {
        status: true,
        telegramAccount: { select: { telegramId: true, chatId: true } },
      },
    });
    if (!user) throw new NotFoundException();
    if (user.status === 'BLOCKED') throw new ConflictException('Пользователь заблокирован.');
    if (!user.telegramAccount) throw new ConflictException('Telegram не привязан.');
    const telegramId = user.telegramAccount.telegramId;
    const chatId = user.telegramAccount.chatId;
    await this.db.$transaction(async (tx) => {
      await tx.telegramDelivery.create({
        data: {
          userId: id,
          chatId,
          kind: 'test',
          dedupeKey: 'test:' + id + ':' + randomUUID(),
          text: 'Тестовое сообщение MintyFlow. Связь с Telegram-ботом работает.',
        },
      });
      await auditSecurity(tx, {
        actorId: admin.userId,
        targetUserId: id,
        category: 'admin',
        action: 'admin.user.test_telegram',
        metadata: { telegramId },
        client: clientOf(req),
      });
    });
    return { queued: true };
  }

  @Post('users/:id/admin')
  @HttpCode(204)
  async adminRole(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdminRoleChangeInput,
    @Req() req: Request,
  ) {
    const admin = await this.confirmAdmin(cookie, body);
    const makeAdmin = body.admin;
    if (id === admin.userId && !makeAdmin) throw new ConflictException('Нельзя снять роль администратора с себя.');
    await this.db.$transaction(async (tx) => {
      const activeAdmins = await lockActiveAdmins(tx);
      const target = await tx.user.findUnique({
        where: { id },
        select: { isAdmin: true, status: true },
      });
      if (!target) throw new NotFoundException();
      if (makeAdmin && target.status === 'BLOCKED')
        throw new ConflictException('Нельзя назначить администратором заблокированного пользователя.');
      if (target.isAdmin === makeAdmin) return;
      if (!makeAdmin && target.isAdmin && target.status === 'ACTIVE' && activeAdmins.length <= 1)
        throw new ConflictException('Нельзя снять роль последнего администратора.');
      const updated = await tx.user.updateMany({
        where: { id, isAdmin: target.isAdmin, status: target.status },
        data: { isAdmin: makeAdmin },
      });
      if (!updated.count) throw new ConflictException('Роль уже изменилась.');
      await auditSecurity(tx, {
        actorId: admin.userId,
        targetUserId: id,
        category: 'admin',
        action: 'admin.user.role',
        metadata: { admin: makeAdmin },
        client: clientOf(req),
      });
    });
  }

  @Post('registration')
  @HttpCode(204)
  async registration(@Headers('cookie') cookie: string, @Body() body: AdminRegistrationInput, @Req() req: Request) {
    const admin = await this.confirmAdmin(cookie, body);
    await this.db.$transaction(async (tx) => {
      await tx.installation.update({ where: { id: 1 }, data: { registrationOpen: body.open } });
      await audit(tx, {
        actorId: admin.userId,
        targetUserId: admin.userId,
        category: 'admin',
        action: 'admin.registration',
        metadata: { open: body.open },
        client: clientOf(req),
      });
    });
  }
}
