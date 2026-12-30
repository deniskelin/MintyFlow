import { BadRequestException, Body, Controller, Post, UseGuards } from '@nestjs/common';
import { calendarVersion, russianCalendar, scheduledDate, toDateOnly } from '@mintyflow/core';
import { AuthGuard } from './access.js';
import type { CalendarInput } from '@mintyflow/contracts';
import { Portfolio, PortfolioWrite, type WritePortfolioRequest } from './portfolio-request.js';
import { today } from './schedule.js';
import { SeriesPlan } from './series/index.js';
import { PortfolioStorage } from './storage/portfolio.js';
import type { Prisma } from './generated/prisma/client.js';

export async function calendarFor(tx: Prisma.TransactionClient, id: string) {
  const p = await tx.portfolio.findUniqueOrThrow({ where: { id }, select: { calendarVersion: true } });
  return russianCalendar(p.calendarVersion);
}
@Controller('api/portfolios/:portfolioId/calendar')
@UseGuards(AuthGuard)
export class CalendarController {
  @Post()
  @PortfolioWrite('any')
  async apply(@Portfolio() ctx: WritePortfolioRequest, @Body() body: CalendarInput) {
    const { tx, portfolioId, userId } = ctx;
    const action = body.action;
    if (action !== 'SEEN') await ctx.requireWrite();
    ctx.declareAudit({
      category: 'calendar',
      action: 'calendar.' + action.toLowerCase(),
      entityId: portfolioId,
      metadata: { action },
    });
    const where = { id: portfolioId };
    const p = await tx.portfolio.findUniqueOrThrow({ where });
    if (action === 'SEEN' || action === 'DISMISS') {
      const key = action === 'SEEN' ? 'calendarSeen' : 'calendarDismissed';
      if (!p[key].includes(userId)) await tx.portfolio.update({ where, data: { [key]: { push: userId } } });
      return { ok: true };
    }
    if (action !== 'LOAD') throw new BadRequestException();
    await tx.user.updateMany({
      where: { id: userId, calendarVersion: { lt: calendarVersion } },
      data: { calendarVersion },
    });
    if (p.calendarVersion >= calendarVersion) return { ok: true };
    const changes: { name: string; before: string; after: string }[] = [];
    const calendar = russianCalendar(calendarVersion);
    const rows = await tx.operation.findMany({
      where: {
        portfolioId,
        seriesId: { not: null },
        manualDate: false,
        closed: false,
        purgeAt: null,
        payments: { none: {} },
        due: { gte: today() },
      },
      include: { series: { select: { schedule: true } } },
      orderBy: { due: 'asc' },
    });
    const seriesIds = new Set<string>();
    const updates = new Map<string, string[]>();
    for (const o of rows) {
      const rule = SeriesPlan.schedule(o.series!.schedule);
      if (rule.calendar !== 'RU') continue;
      const { date, provisional } = scheduledDate(toDateOnly(o.scheduled!), o.slot!, rule, calendar);
      if (o.due === date && o.provisional === provisional) continue;
      seriesIds.add(o.seriesId!);
      if (date !== o.due && !o.cancelled && !o.suspended)
        changes.push({ name: o.name, before: o.due, after: date });
      const key = date + Number(provisional);
      const group = updates.get(key) ?? [];
      group.push(o.id);
      updates.set(key, group);
    }
    for (const [key, ids] of updates) {
      const date = key.slice(0, 10);
      await tx.operation.updateMany({
        where: { id: { in: ids } },
        data: { due: date, planned: date, provisional: key.endsWith('1') },
      });
    }
    await tx.recurringSeries.updateMany({
      where: { id: { in: [...seriesIds] } },
      data: { revision: { increment: 1 } },
    });
    await tx.portfolio.update({
      where,
      data: {
        calendarVersion,
        calendarChanges: PortfolioStorage.encodeCalendarChanges(changes),
        calendarSeen: [],
      },
    });
    return { ok: true };
  }
}
