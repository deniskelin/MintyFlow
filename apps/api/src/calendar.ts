import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { calendarVersion, russianCalendar, scheduledDate, toDateOnly, type Schedule } from '@mintyflow/core';
import { Access, AuthGuard, field } from './access.js';
import { Database } from './database.js';
import { writable, permission } from './portfolio-access.js';
import { writePortfolios } from './plan.js';
import { today } from './schedule.js';
import type { Prisma } from './generated/prisma/client.js';

export async function calendarFor(tx: Prisma.TransactionClient, id: string) {
  const p = await tx.portfolio.findUniqueOrThrow({ where: { id }, select: { calendarVersion: true } });
  return russianCalendar(p.calendarVersion);
}
@Controller('api/portfolios/:portfolioId/calendar')
@UseGuards(AuthGuard)
export class CalendarController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  @Post()
  async apply(
    @Headers('cookie') cookie: string,
    @Param('portfolioId', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.access.require(cookie);
    const action = field(body, 'action');
    return writePortfolios(
      this.db,
      async (tx) => {
        if (action === 'SEEN') await permission(tx, id, userId);
        else await writable(tx, id, userId);
        const where = { id };
        const p = await tx.portfolio.findUniqueOrThrow({ where });
        if (action === 'SEEN' || action === 'DISMISS') {
          const key = action === 'SEEN' ? 'calendarSeen' : 'calendarDismissed';
          if (!p[key].includes(userId)) await tx.portfolio.update({ where, data: { [key]: { push: userId } } });
          return { ok: true };
        }
        if (action !== 'LOAD') throw new BadRequestException();
        if (p.calendarVersion >= calendarVersion) return { ok: true };
        const changes: { name: string; before: string; after: string }[] = [];
        const calendar = russianCalendar(calendarVersion);
        const rows = await tx.operation.findMany({
          where: {
            portfolioId: id,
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
          const rule = o.series!.schedule as Schedule;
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
        await tx.portfolio.update({ where, data: { calendarVersion, calendarChanges: changes, calendarSeen: [] } });
        return { ok: true };
      },
      {
        actorId: userId,
        category: 'calendar',
        action: 'calendar.' + action.toLowerCase(),
        entityId: id,
        metadata: { action },
      },
    );
  }
}
