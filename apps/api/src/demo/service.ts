import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import {
  demoFixtures,
  type AdminDemoPage,
  type AdminDemoQuery,
  type DemoSessionActive,
} from '@mintyflow/contracts';
import { sessionHash } from '../access.js';
import { audit, clientOf } from '../audit.js';
import { Database } from '../database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { todayIn } from '../timezone.js';
import { buildDemoFixture } from './fixtures.js';
import { assertDemoQuota, DEMO_LOCK_KEY, demoConfig, demoStoredBytes, demoLimitError } from './quota.js';
import { demoDebug, demoEnabled, demoTokenFromCookie, demoTokenHash } from './shared.js';

type CabinetWithUser = Prisma.DemoCabinetGetPayload<{ include: { user: true; source: true } }>;

const DEMO_TIMEZONE = 'Europe/Moscow';

@Injectable()
export class DemoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DemoService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly db: Database) {}

  onModuleInit() {
    const cfg = demoConfig();
    const interval = Math.max(500, Math.min(cfg.cleanupIntervalMs, 60000));
    this.timer = setInterval(() => {
      void this.tick();
    }, interval);
    this.timer.unref();
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.cleanupExpired();
    } catch (error) {
      this.logger.error(
        'Не удалось очистить просроченные демо-кабинеты.',
        error instanceof Error ? error.name : '',
      );
    } finally {
      this.running = false;
    }
  }

  private activeView(cabinet: CabinetWithUser, token: string): DemoSessionActive & { token: string } {
    const debug = demoDebug();
    return {
      active: true,
      sessionId: cabinet.id,
      user: { id: cabinet.user.id, email: null, isAdmin: false, timezone: cabinet.user.timezone },
      expiresAt: cabinet.expiresAt.toISOString(),
      fixture: cabinet.fixture,
      timezone: cabinet.user.timezone,
      debug,
      ...(debug ? { fixtures: [...demoFixtures] } : {}),
      token,
    };
  }

  private async resolve(cookie: string | undefined) {
    const token = demoTokenFromCookie(cookie);
    if (!token) return { active: null, expired: false, token: null as string | null };
    const hash = demoTokenHash(token);
    const cabinet = await this.db.demoCabinet.findUnique({
      where: { tokenHash: hash },
      include: { user: true, source: true },
    });
    if (!cabinet) return { active: null, expired: true, token: null as string | null };
    if (cabinet.expiresAt.getTime() <= Date.now())
      return { active: null, expired: true, token: null as string | null };
    return { active: cabinet, expired: false, token };
  }

  private async sourceUser(cookie: string | undefined) {
    const hash = sessionHash(cookie);
    if (!hash) return null;
    const session = await this.db.session.findFirst({
      where: { tokenHash: hash, expiresAt: { gt: new Date() }, user: { kind: 'USER' } },
      select: { userId: true },
    });
    return session?.userId ?? null;
  }

  private fixture(value: unknown, fallback: string) {
    const cfg = demoConfig();
    if (!cfg.debug) return fallback === 'family' || !fallback ? 'family' : fallback;
    const raw = typeof value === 'string' && value ? value : fallback;
    if (!(demoFixtures as readonly string[]).includes(raw))
      throw new BadRequestException({ code: 'demo_invalid', message: 'Неизвестный набор данных демо.' });
    return raw;
  }

  private async deleteCabinetTx(tx: Prisma.TransactionClient, cabinet: { id: string; userId: string }) {
    await tx.syncCommand.deleteMany({ where: { userId: cabinet.userId } });
    await tx.auditEvent.deleteMany({
      where: { OR: [{ actorId: cabinet.userId }, { targetUserId: cabinet.userId }] },
    });
    await tx.portfolio.deleteMany({ where: { ownerId: cabinet.userId } });
    await tx.demoCabinet.deleteMany({ where: { id: cabinet.id } });
    await tx.user.deleteMany({ where: { id: cabinet.userId } });
  }

  private async createCabinet(
    tx: Prisma.TransactionClient,
    fixture: string,
    sourceUserId: string | null,
    expiresAt: Date,
    token: string,
    excludeCabinetId?: string,
    checkQuota = true,
  ) {
    const now = new Date();
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${DEMO_LOCK_KEY})`;
    const cfg = demoConfig();
    if (!cfg.enabled)
      throw new ServiceUnavailableException({ code: 'demo_disabled', message: 'Демо временно отключено.' });
    const active = await tx.demoCabinet.count({
      where: {
        expiresAt: { gt: now },
        ...(excludeCabinetId ? { id: { not: excludeCabinetId } } : {}),
      },
    });
    if (active >= cfg.maxActive)
      throw new ServiceUnavailableException({
        code: 'demo_unavailable',
        message: 'Сейчас открыто слишком много демо-кабинетов. Попробуйте позже.',
      });
    const user = await tx.user.create({
      data: {
        kind: 'DEMO',
        email: null,
        timezone: DEMO_TIMEZONE,
        onboarded: true,
        intro: { revision: 0, status: 'skipped', goals: [], completed: [], links: {}, hidden: true, family: false },
        seenHints: [],
        selection: [],
        calendarVersion: 0,
      },
    });
    const cabinet = await tx.demoCabinet.create({
      data: {
        userId: user.id,
        sourceUserId,
        tokenHash: demoTokenHash(token),
        fixture,
        expiresAt,
      },
      include: { user: true, source: true },
    });
    await buildDemoFixture(tx, user.id, fixture, todayIn(DEMO_TIMEZONE, now));
    if (checkQuota) await assertDemoQuota(tx, user.id);
    return cabinet;
  }

  async session(cookie: string | undefined) {
    const current = await this.resolve(cookie);
    if (!current.active) return { active: false as const, ...(current.expired ? { expired: true } : {}) };
    const { token: _token, ...view } = this.activeView(current.active, current.token);
    void _token;
    return view;
  }

  async start(cookie: string | undefined, body: { fixture?: string } | undefined) {
    const current = await this.resolve(cookie);
    if (current.active) {
      const { token, ...view } = this.activeView(current.active, current.token);
      return { view, token, reused: true };
    }
    if (!demoEnabled())
      throw new ServiceUnavailableException({ code: 'demo_disabled', message: 'Демо временно отключено.' });
    const cfg = demoConfig();
    const fixture = this.fixture(body?.fixture, 'family');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + cfg.ttlMs);
    const source = await this.sourceUser(cookie);
    const oldToken = demoTokenFromCookie(cookie);
    const cabinet = await this.db.$transaction(
      async (tx) => {
        if (oldToken) {
          const expired = await tx.demoCabinet.findUnique({
            where: { tokenHash: demoTokenHash(oldToken) },
            select: { id: true, userId: true, expiresAt: true },
          });
          if (expired && expired.expiresAt.getTime() <= Date.now()) await this.deleteCabinetTx(tx, expired);
        }
        return this.createCabinet(tx, fixture, source, expiresAt, token);
      },
      { timeout: 60000 },
    );
    const { token: _token, ...view } = this.activeView(cabinet, token);
    void _token;
    return { view, token, reused: false };
  }

  async reset(cookie: string | undefined, body: { expectedSessionId: string; fixture?: string } | undefined) {
    const current = await this.resolve(cookie);
    if (!current.active || !current.token || current.active.id !== body?.expectedSessionId)
      throw new ConflictException({
        code: 'demo_stale',
        message: 'Демо-сессия уже изменилась. Обновите состояние.',
      });
    if (!demoEnabled())
      throw new ServiceUnavailableException({ code: 'demo_disabled', message: 'Демо временно отключено.' });
    const cfg = demoConfig();
    const fixture = this.fixture(body?.fixture, current.active.fixture);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + cfg.ttlMs);
    const source = current.active.sourceUserId ?? (await this.sourceUser(cookie));
    const oldToken = current.token;
    const cabinet = await this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${DEMO_LOCK_KEY})`;
        const old = await tx.demoCabinet.findUnique({
          where: { tokenHash: demoTokenHash(oldToken) },
          include: { user: true },
        });
        if (!old || old.id !== body.expectedSessionId)
          throw new ConflictException({
            code: 'demo_stale',
            message: 'Демо-сессия уже изменилась. Обновите состояние.',
          });
        const created = await this.createCabinet(tx, fixture, source, expiresAt, token, old.id, false);
        await this.deleteCabinetTx(tx, old);
        await assertDemoQuota(tx, created.userId);
        return created;
      },
      { timeout: 60000 },
    );
    const { token: _token, ...view } = this.activeView(cabinet, token);
    void _token;
    return { view, token };
  }

  async end(cookie: string | undefined, body: { expectedSessionId: string } | undefined) {
    const current = await this.resolve(cookie);
    if (!current.active) return { cleared: true };
    if (current.active.id !== body?.expectedSessionId)
      throw new ConflictException({
        code: 'demo_stale',
        message: 'Демо-сессия уже изменилась. Обновите состояние.',
      });
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${DEMO_LOCK_KEY})`;
      const old = await tx.demoCabinet.findUnique({
        where: { id: current.active.id },
        select: { id: true, userId: true },
      });
      if (old) await this.deleteCabinetTx(tx, old);
    });
    return { cleared: true };
  }

  async cleanupExpired(now = new Date()) {
    const rows = await this.db.demoCabinet.findMany({
      where: { expiresAt: { lte: now } },
      orderBy: { expiresAt: 'asc' },
      take: 20,
      select: { id: true },
    });
    let removed = 0;
    for (const row of rows) {
      try {
        const ok = await this.db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${DEMO_LOCK_KEY})`;
          const current = await tx.demoCabinet.findUnique({
            where: { id: row.id },
            select: { id: true, userId: true, expiresAt: true },
          });
          if (!current || current.expiresAt.getTime() > now.getTime()) return false;
          await this.deleteCabinetTx(tx, current);
          return true;
        });
        if (ok) removed += 1;
      } catch (error) {
        this.logger.error('Не удалось удалить демо-кабинет.', error instanceof Error ? error.name : '');
      }
    }
    return removed;
  }

  private async countsFor(userId: string) {
    const portfolioIds = (
      await this.db.portfolio.findMany({ where: { ownerId: userId }, select: { id: true } })
    ).map((item) => item.id);
    const p = { portfolioId: { in: portfolioIds } };
    const [
      accounts,
      operations,
      categories,
      goals,
      envelopes,
      scenarios,
      series,
      snapshots,
      templates,
      importProfiles,
      importRules,
      notifications,
      pledges,
      links,
    ] = await Promise.all([
      this.db.account.count({ where: { type: { portfolioId: { in: portfolioIds } } } }),
      this.db.operation.count({ where: p }),
      this.db.category.count({ where: p }),
      this.db.planGoal.count({ where: p }),
      this.db.budgetEnvelope.count({ where: p }),
      this.db.planScenario.count({ where: p }),
      this.db.recurringSeries.count({ where: p }),
      this.db.planSnapshot.count({ where: p }),
      this.db.operationTemplate.count({ where: p }),
      this.db.importProfile.count({ where: p }),
      this.db.importRule.count({ where: p }),
      this.db.notification.count({ where: { userId } }),
      this.db.familyPledge.count({ where: p }),
      this.db.familyContributionLink.count({ where: { pledge: { portfolioId: { in: portfolioIds } } } }),
    ]);
    const counts = {
      portfolios: portfolioIds.length,
      accounts,
      operations,
      categories,
      goals,
      envelopes,
      scenarios,
      series,
      snapshots,
      templates,
      importProfiles,
      importRules,
      notifications,
      pledges,
      links,
      total: 0,
    };
    counts.total =
      counts.portfolios +
      counts.accounts +
      counts.operations +
      counts.categories +
      counts.goals +
      counts.envelopes +
      counts.scenarios +
      counts.series +
      counts.snapshots +
      counts.templates +
      counts.importProfiles +
      counts.importRules +
      counts.notifications +
      counts.pledges +
      counts.links;
    return counts;
  }

  async adminList(query: AdminDemoQuery): Promise<AdminDemoPage> {
    const cfg = demoConfig();
    const page = Math.max(1, Number(query.page ?? '1'));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? '50')));
    const now = new Date();
    const status = query.status ?? 'ACTIVE';
    const where: Prisma.DemoCabinetWhereInput = {};
    if (status === 'ACTIVE') where.expiresAt = { gt: now };
    if (status === 'EXPIRED') where.expiresAt = { lte: now };
    if (query.fixture) where.fixture = query.fixture;
    if (query.source === 'ACCOUNT') where.sourceUserId = { not: null };
    if (query.source === 'ANONYMOUS') where.sourceUserId = null;
    const q = (query.q ?? '').trim();
    if (q) {
      const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(q);
      where.OR = [
        ...(uuid ? [{ id: q }, { userId: q }, { sourceUserId: q }] : []),
        { source: { email: { contains: q, mode: 'insensitive' } } },
      ];
    }
    const [total, rows, active, expired] = await Promise.all([
      this.db.demoCabinet.count({ where }),
      this.db.demoCabinet.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: { user: true, source: { select: { id: true, email: true } } },
      }),
      this.db.demoCabinet.count({ where: { expiresAt: { gt: now } } }),
      this.db.demoCabinet.count({ where: { expiresAt: { lte: now } } }),
    ]);
    const items = await Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        fixture: row.fixture,
        status: row.expiresAt.getTime() > now.getTime() ? ('ACTIVE' as const) : ('EXPIRED' as const),
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        remainingMs: Math.max(0, row.expiresAt.getTime() - now.getTime()),
        source: row.source ? { id: row.source.id, email: row.source.email } : null,
        demoUserId: row.userId,
        approximateBytes: await demoStoredBytes(this.db, row.userId),
        counts: await this.countsFor(row.userId),
      })),
    );
    const totalBytesApprox = await demoStoredBytes(this.db, null);
    return {
      items,
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      summary: {
        active,
        expired,
        activeBytesApprox: totalBytesApprox,
        totalBytesApprox,
      },
      limits: {
        enabled: cfg.enabled,
        maxActive: cfg.maxActive,
        maxStoredBytes: cfg.maxStoredBytes,
        maxTotalStoredBytes: cfg.maxTotalStoredBytes,
      },
    };
  }

  async terminate(id: string, actorId: string, client?: ReturnType<typeof clientOf>) {
    const cabinet = await this.db.demoCabinet.findUnique({
      where: { id },
      select: { id: true, userId: true, fixture: true },
    });
    if (!cabinet) return;
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${DEMO_LOCK_KEY})`;
      const current = await tx.demoCabinet.findUnique({
        where: { id },
        select: { id: true, userId: true, fixture: true },
      });
      if (!current) return;
      await this.deleteCabinetTx(tx, current);
      await audit(tx, {
        actorId,
        category: 'admin',
        action: 'admin.demo.terminate',
        metadata: { sessionId: current.id, fixture: current.fixture },
        ...(client ? { client } : {}),
      });
    });
  }

  async cleanupByAdmin(actorId: string, client?: ReturnType<typeof clientOf>) {
    const removed = await this.cleanupExpired();
    if (removed > 0) {
      await audit(this.db, {
        actorId,
        category: 'admin',
        action: 'admin.demo.cleanup',
        metadata: { removed },
        ...(client ? { client } : {}),
      });
    }
    return { removed };
  }

  assertForbiddenInDemo() {
    throw new ForbiddenException({ code: 'demo_forbidden', message: 'Действие недоступно в демо-режиме.' });
  }
}

export { demoLimitError };
