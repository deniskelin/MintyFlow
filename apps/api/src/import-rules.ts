import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { ImportRule, ImportRuleInput, ImportRuleOrderInput } from '@mintyflow/contracts';
import { AuthGuard } from './access.js';
import { Database } from './database.js';
import { cleanRuleDescription, normalizeImportText, normalizeRuleTags } from './import-rule-match.js';
import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';
import type { Prisma } from './generated/prisma/client.js';

const importRuleSelect = {
  id: true,
  kind: true,
  accountId: true,
  description: true,
  categoryId: true,
  tags: true,
  enabled: true,
  position: true,
} satisfies Prisma.ImportRuleSelect;

type ImportRuleRow = Prisma.ImportRuleGetPayload<{ select: typeof importRuleSelect }>;

function presentRule(row: ImportRuleRow): ImportRule {
  return {
    id: row.id,
    kind: row.kind,
    accountId: row.accountId,
    description: row.description,
    categoryId: row.categoryId,
    tags: row.tags,
    enabled: row.enabled,
    position: row.position,
  };
}

async function validateRule(tx: Prisma.TransactionClient, portfolioId: string, body: ImportRuleInput) {
  const description = cleanRuleDescription(body.description);
  const normalized = normalizeImportText(description);
  if (!normalized) throw new BadRequestException();
  const categoryId = body.categoryId || null;
  const accountId = body.accountId || null;
  const tags = normalizeRuleTags(body.tags ?? []);
  if (!categoryId && !tags.length) throw new BadRequestException();
  if (categoryId) {
    const category = await tx.category.findFirst({
      where: { id: categoryId, portfolioId },
      select: { id: true },
    });
    if (!category) throw new NotFoundException();
  }
  if (accountId) {
    const account = await tx.account.findFirst({
      where: { id: accountId, type: { portfolioId } },
      select: { id: true },
    });
    if (!account) throw new NotFoundException();
  }
  return { description, normalized, categoryId, accountId, tags };
}

@Controller('api/portfolios/:portfolioId/import-rules')
@UseGuards(AuthGuard)
export class ImportRulesController {
  constructor(private readonly db: Database) {}

  @Get()
  @PortfolioRead()
  async list(@Portfolio() ctx: ReadPortfolioRequest): Promise<ImportRule[]> {
    if (ctx.role === 'VIEWER' || ctx.archived) throw new ForbiddenException();
    const rows = await this.db.importRule.findMany({
      where: { portfolioId: ctx.portfolioId },
      select: importRuleSelect,
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
    return rows.map(presentRule);
  }

  @Post()
  @PortfolioWrite()
  async create(@Portfolio() ctx: WritePortfolioRequest, @Body() body: ImportRuleInput): Promise<ImportRule> {
    const { tx, portfolioId } = ctx;
    const data = await validateRule(tx, portfolioId, body);
    const aggregate = await tx.importRule.aggregate({
      where: { portfolioId },
      _max: { position: true },
    });
    const row = await tx.importRule.create({
      data: {
        portfolioId,
        position: (aggregate._max.position ?? -1) + 1,
        enabled: body.enabled ?? true,
        kind: body.kind,
        description: data.description,
        normalized: data.normalized,
        accountId: data.accountId,
        categoryId: data.categoryId,
        tags: data.tags,
      },
      select: importRuleSelect,
    });
    ctx.declareAudit({
      category: 'exchange',
      action: 'importRule.create',
      entityId: row.id,
      metadata: { enabled: row.enabled },
    });
    return presentRule(row);
  }

  @Post('order')
  @PortfolioWrite()
  async order(@Portfolio() ctx: WritePortfolioRequest, @Body() body: ImportRuleOrderInput): Promise<ImportRule[]> {
    const { tx, portfolioId } = ctx;
    const existing = await tx.importRule.findMany({
      where: { portfolioId },
      select: { id: true },
    });
    const ids = new Set(existing.map((row) => row.id));
    if (body.ids.length !== ids.size || body.ids.some((id) => !ids.has(id))) throw new BadRequestException();
    await tx.$executeRaw`UPDATE "ImportRule" SET "position" = -1 - "position" WHERE "portfolioId" = ${portfolioId}::uuid`;
    for (const [position, id] of body.ids.entries()) {
      await tx.importRule.update({ where: { id }, data: { position } });
    }
    const rows = await tx.importRule.findMany({
      where: { portfolioId },
      select: importRuleSelect,
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
    ctx.declareAudit({
      category: 'exchange',
      action: 'importRule.order',
      metadata: { count: rows.length },
    });
    return rows.map(presentRule);
  }

  @Post(':id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async remove(@Portfolio() ctx: WritePortfolioRequest, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const result = await ctx.tx.importRule.deleteMany({ where: { id, portfolioId: ctx.portfolioId } });
    if (!result.count) throw new NotFoundException();
    ctx.declareAudit({ category: 'exchange', action: 'importRule.remove', entityId: id });
  }

  @Post(':id')
  @PortfolioWrite()
  async update(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ImportRuleInput,
  ): Promise<ImportRule> {
    const { tx, portfolioId } = ctx;
    const existing = await tx.importRule.findFirst({
      where: { id, portfolioId },
      select: { id: true, enabled: true },
    });
    if (!existing) throw new NotFoundException();
    const data = await validateRule(tx, portfolioId, body);
    const row = await tx.importRule.update({
      where: { id },
      data: {
        enabled: body.enabled ?? existing.enabled,
        kind: body.kind,
        description: data.description,
        normalized: data.normalized,
        accountId: data.accountId,
        categoryId: data.categoryId,
        tags: data.tags,
      },
      select: importRuleSelect,
    });
    ctx.declareAudit({
      category: 'exchange',
      action: 'importRule.update',
      entityId: row.id,
      metadata: { enabled: row.enabled },
    });
    return presentRule(row);
  }
}
