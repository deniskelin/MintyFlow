import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type {
  FamilyContributionMonth,
  FamilyLink,
  FamilyLinkInput,
  FamilyPledge,
  FamilyPledgeSaveInput,
} from '@mintyflow/contracts';
import { monthSchema } from '@mintyflow/contracts';
import { AuthGuard } from './access.js';
import { authorLabel } from './authors.js';
import { Database } from './database.js';
import {
  calculateFamilyMonth,
  familyCandidates,
  operationProgress,
  type FamilyMonthLink,
  type FamilyMonthOperation,
  type FamilyMonthPerson,
  type FamilyMonthPledge,
} from './family-contributions-model.js';
import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import type { Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

const userSelect = { id: true, email: true, telegramAccount: { select: { username: true } } } as const;

const operationSelect = {
  id: true,
  kind: true,
  name: true,
  planned: true,
  due: true,
  amount: true,
  closed: true,
  cancelled: true,
  payments: { select: { date: true, amount: true } },
} as const;

const linkSelect = {
  id: true,
  pledgeId: true,
  operationId: true,
  beneficiaryId: true,
  createdAt: true,
  operation: { select: operationSelect },
} as const;

const pledgeSelect = {
  id: true,
  portfolioId: true,
  month: true,
  userId: true,
  promisedAmount: true,
  dueDate: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.FamilyPledgeSelect;

type PledgeRow = Prisma.FamilyPledgeGetPayload<{ select: typeof pledgeSelect }>;
type LinkRow = Prisma.FamilyContributionLinkGetPayload<{ select: typeof linkSelect }>;
type OperationRow = Prisma.OperationGetPayload<{ select: typeof operationSelect }>;

function asContributionKind(kind: string): 'TRANSFER_IN' | 'INCOME' {
  return kind === 'INCOME' ? 'INCOME' : 'TRANSFER_IN';
}

function toModelOperation(operation: OperationRow): FamilyMonthOperation {
  return {
    id: operation.id,
    kind: asContributionKind(operation.kind),
    name: operation.name,
    planned: operation.planned,
    due: operation.due,
    amount: operation.amount,
    closed: operation.closed,
    cancelled: operation.cancelled,
    payments: operation.payments.map((payment) => ({ date: payment.date, amount: payment.amount })),
  };
}

function presentPledge(row: PledgeRow): FamilyPledge {
  return {
    id: row.id,
    portfolioId: row.portfolioId,
    month: row.month,
    participantId: row.userId,
    promisedAmount: row.promisedAmount.toString(),
    dueDate: row.dueDate,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function presentLink(row: LinkRow): FamilyLink {
  const operation = toModelOperation(row.operation);
  const { contributed, planned } = operationProgress(operation);
  return {
    id: row.id,
    pledgeId: row.pledgeId,
    operationId: row.operationId,
    beneficiaryId: row.beneficiaryId,
    kind: operation.kind,
    name: operation.name,
    date: operation.due,
    actualDates: [...operation.payments]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((payment) => ({ date: payment.date, amount: payment.amount.toString() })),
    contributed: contributed.toString(),
    planned: planned.toString(),
    createdAt: row.createdAt.toISOString(),
  };
}

async function isPortfolioParticipant(tx: Tx, portfolioId: string, userId: string) {
  const portfolio = await tx.portfolio.findUnique({
    where: { id: portfolioId },
    select: { ownerId: true },
  });
  if (!portfolio) throw new NotFoundException();
  if (portfolio.ownerId === userId) return true;
  return !!(await tx.membership.findUnique({
    where: { portfolioId_userId: { portfolioId, userId } },
    select: { userId: true },
  }));
}

async function assertHistoryParticipant(tx: Tx, portfolioId: string, userId: string) {
  if (await isPortfolioParticipant(tx, portfolioId, userId)) return;
  const pledge = await tx.familyPledge.findFirst({
    where: { portfolioId, userId },
    select: { id: true },
  });
  if (pledge) return;
  const link = await tx.familyContributionLink.findFirst({
    where: { pledge: { portfolioId }, beneficiaryId: userId },
    select: { id: true },
  });
  if (link) return;
  throw new NotFoundException();
}

async function assertTransferAccess(
  tx: Tx,
  portfolioId: string,
  operation: { kind: string; group: string | null },
  userId: string,
) {
  if (operation.kind !== 'TRANSFER_IN') return;
  if (!operation.group) throw new BadRequestException();
  const peers = await tx.operation.findMany({
    where: { group: operation.group, portfolioId: { not: portfolioId } },
    select: {
      portfolioId: true,
      portfolio: { select: { id: true, ownerId: true, archived: true, purgeAt: true } },
    },
  });
  const others = [...new Map(peers.map((peer) => [peer.portfolioId, peer.portfolio])).values()];
  if (!others.length) throw new BadRequestException();
  for (const other of others) {
    if (!other || other.purgeAt) throw new NotFoundException();
    if (other.archived) throw new ForbiddenException();
    if (other.ownerId === userId) continue;
    const member = await tx.membership.findUnique({
      where: { portfolioId_userId: { portfolioId: other.id, userId } },
      select: { role: true },
    });
    if (!member) throw new NotFoundException();
    if (member.role === 'VIEWER') throw new ForbiddenException();
  }
}

async function loadMonth(tx: Tx, portfolioId: string, month: string): Promise<FamilyContributionMonth> {
  const portfolio = await tx.portfolio.findUnique({
    where: { id: portfolioId },
    select: {
      ownerId: true,
      owner: { select: userSelect },
      members: {
        select: { userId: true, role: true, user: { select: userSelect } },
        orderBy: { userId: 'asc' },
      },
    },
  });
  if (!portfolio) throw new NotFoundException();

  const people: FamilyMonthPerson[] = [];
  const knownIds = new Set<string>();
  const addParticipant = (person: FamilyMonthPerson) => {
    if (!knownIds.has(person.id)) {
      knownIds.add(person.id);
      people.push(person);
    }
  };
  addParticipant({
    id: portfolio.owner.id,
    label: authorLabel(portfolio.owner),
    role: 'OWNER',
    active: true,
  });
  for (const member of portfolio.members) {
    addParticipant({
      id: member.userId,
      label: authorLabel(member.user),
      role: member.role,
      active: true,
    });
  }

  const [pledges, links, allLinks] = await Promise.all([
    tx.familyPledge.findMany({
      where: { portfolioId, month },
      select: pledgeSelect,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    tx.familyContributionLink.findMany({
      where: {
        pledge: { portfolioId, month },
        operation: {
          portfolioId,
          purgeAt: null,
          suspended: false,
          kind: { in: ['TRANSFER_IN', 'INCOME'] },
        },
      },
      select: linkSelect,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    tx.familyContributionLink.findMany({
      where: { pledge: { portfolioId } },
      select: { operationId: true },
    }),
  ]);

  const referencedIds = new Set<string>();
  for (const pledge of pledges) if (pledge.userId) referencedIds.add(pledge.userId);
  for (const link of links) if (link.beneficiaryId) referencedIds.add(link.beneficiaryId);
  const missingIds = [...referencedIds].filter((id) => !knownIds.has(id));
  if (missingIds.length) {
    const users = await tx.user.findMany({
      where: { id: { in: missingIds } },
      select: userSelect,
    });
    for (const user of users) {
      addParticipant({
        id: user.id,
        label: authorLabel(user),
        role: null,
        active: false,
      });
    }
  }

  const rawCandidates = await tx.operation.findMany({
    where: {
      portfolioId,
      purgeAt: null,
      suspended: false,
      kind: { in: ['TRANSFER_IN', 'INCOME'] },
    },
    select: { ...operationSelect, group: true },
    orderBy: [{ due: 'asc' }, { id: 'asc' }],
  });
  const groups = [
    ...new Set(
      rawCandidates
        .filter((operation) => operation.kind === 'TRANSFER_IN' && operation.group)
        .map((operation) => operation.group!),
    ),
  ];
  const crossPortfolioGroups = new Set<string>();
  if (groups.length) {
    const peers = await tx.operation.findMany({
      where: { group: { in: groups }, portfolioId: { not: portfolioId } },
      select: { group: true },
    });
    for (const peer of peers) if (peer.group) crossPortfolioGroups.add(peer.group);
  }
  const candidateOperations = rawCandidates
    .filter(
      (operation) =>
        operation.kind === 'INCOME' ||
        (operation.kind === 'TRANSFER_IN' && !!operation.group && crossPortfolioGroups.has(operation.group)),
    )
    .map(toModelOperation);
  const linkedOperationIds = new Set(allLinks.map((link) => link.operationId));

  const monthPledges: FamilyMonthPledge[] = pledges.map((pledge) => ({
    id: pledge.id,
    participantId: pledge.userId,
    promised: pledge.promisedAmount,
    dueDate: pledge.dueDate,
  }));
  const monthLinks: FamilyMonthLink[] = links.map((link) => ({
    id: link.id,
    pledgeId: link.pledgeId,
    beneficiaryId: link.beneficiaryId,
    createdAt: link.createdAt.toISOString(),
    operation: toModelOperation(link.operation),
  }));

  return calculateFamilyMonth({
    portfolioId,
    month,
    people,
    pledges: monthPledges,
    links: monthLinks,
    candidates: familyCandidates(candidateOperations, linkedOperationIds),
  });
}

@Controller('api/portfolios/:portfolioId/family-contributions')
@UseGuards(AuthGuard)
export class FamilyContributionsController {
  constructor(private readonly db: Database) {}

  @Get()
  @PortfolioRead()
  async list(
    @Portfolio() ctx: ReadPortfolioRequest,
    @Query('month') rawMonth: string,
  ): Promise<FamilyContributionMonth> {
    const parsed = monthSchema.safeParse(rawMonth);
    if (!parsed.success) throw new BadRequestException();
    return this.db.$transaction((tx) => loadMonth(tx, ctx.portfolioId, parsed.data), {
      isolationLevel: 'RepeatableRead',
      timeout: 20000,
    });
  }

  @Post('pledges')
  @PortfolioWrite()
  async savePledge(
    @Portfolio() ctx: WritePortfolioRequest,
    @Body() body: FamilyPledgeSaveInput,
  ): Promise<FamilyPledge> {
    const { tx, portfolioId } = ctx;
    const dueDate = body.dueDate ?? null;
    const promisedAmount = BigInt(body.promisedAmount);
    const existingById = body.id
      ? await tx.familyPledge.findFirst({ where: { id: body.id, portfolioId }, select: pledgeSelect })
      : null;
    if (body.id && !existingById) throw new NotFoundException();
    const existing =
      existingById ??
      (await tx.familyPledge.findFirst({
        where: { portfolioId, month: body.month, userId: body.participantId },
        select: pledgeSelect,
      }));
    const participantAllowed =
      existing?.userId === body.participantId ||
      (await isPortfolioParticipant(tx, portfolioId, body.participantId));
    if (!participantAllowed) throw new NotFoundException();
    if (existingById) {
      const duplicate = await tx.familyPledge.findFirst({
        where: {
          portfolioId,
          month: body.month,
          userId: body.participantId,
          id: { not: existingById.id },
        },
        select: { id: true },
      });
      if (duplicate) throw new ConflictException();
    }
    const row = existingById
      ? await tx.familyPledge.update({
          where: { id: existingById.id },
          data: {
            month: body.month,
            userId: body.participantId,
            promisedAmount,
            dueDate,
          },
          select: pledgeSelect,
        })
      : await tx.familyPledge.upsert({
          where: {
            portfolioId_month_userId: {
              portfolioId,
              month: body.month,
              userId: body.participantId,
            },
          },
          update: { promisedAmount, dueDate },
          create: {
            portfolioId,
            month: body.month,
            userId: body.participantId,
            promisedAmount,
            dueDate,
          },
          select: pledgeSelect,
        });
    ctx.declareAudit({
      category: 'portfolio',
      action: existing ? 'family.pledge.update' : 'family.pledge.create',
      entityId: row.id,
      metadata: { month: row.month },
    });
    return presentPledge(row);
  }

  @Post('pledges/:id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async removePledge(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    const { tx, portfolioId } = ctx;
    const result = await tx.familyPledge.deleteMany({ where: { id, portfolioId } });
    if (!result.count) throw new NotFoundException();
    ctx.declareAudit({ category: 'portfolio', action: 'family.pledge.remove', entityId: id });
  }

  @Post('links')
  @PortfolioWrite()
  async saveLink(@Portfolio() ctx: WritePortfolioRequest, @Body() body: FamilyLinkInput): Promise<FamilyLink> {
    const { tx, portfolioId, userId } = ctx;
    const pledge = await tx.familyPledge.findFirst({
      where: { id: body.pledgeId, portfolioId },
      select: { id: true, month: true, userId: true },
    });
    if (!pledge) throw new NotFoundException();
    const operation = await tx.operation.findFirst({
      where: {
        id: body.operationId,
        portfolioId,
        suspended: false,
        purgeAt: null,
        kind: { in: ['TRANSFER_IN', 'INCOME'] },
      },
      select: { ...operationSelect, group: true },
    });
    if (!operation) throw new NotFoundException();
    if (operation.cancelled) throw new BadRequestException();
    await assertTransferAccess(tx, portfolioId, operation, userId);

    const beneficiaryId = body.beneficiaryId ?? pledge.userId;
    if (!beneficiaryId) throw new BadRequestException();
    await assertHistoryParticipant(tx, portfolioId, beneficiaryId);

    const existing = await tx.familyContributionLink.findFirst({
      where: { operationId: operation.id },
      select: { id: true, pledge: { select: { portfolioId: true } } },
    });
    if (existing && existing.pledge.portfolioId !== portfolioId) throw new NotFoundException();
    const row = await tx.familyContributionLink.upsert({
      where: { operationId: operation.id },
      update: { pledgeId: pledge.id, beneficiaryId },
      create: { pledgeId: pledge.id, operationId: operation.id, beneficiaryId },
      select: linkSelect,
    });
    ctx.declareAudit({
      category: 'portfolio',
      action: existing ? 'family.link.update' : 'family.link.create',
      entityId: row.id,
      metadata: { month: pledge.month },
    });
    return presentLink(row);
  }

  @Post('links/:id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async removeLink(@Portfolio() ctx: WritePortfolioRequest, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const { tx, portfolioId } = ctx;
    const link = await tx.familyContributionLink.findFirst({
      where: { id, pledge: { portfolioId } },
      select: { id: true, pledge: { select: { month: true } } },
    });
    if (!link) throw new NotFoundException();
    await tx.familyContributionLink.delete({ where: { id } });
    ctx.declareAudit({
      category: 'portfolio',
      action: 'family.link.remove',
      entityId: id,
      metadata: { month: link.pledge.month },
    });
  }
}
