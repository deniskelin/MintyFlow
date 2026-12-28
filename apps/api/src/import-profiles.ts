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
import {
  type ImportProfile,
  type ImportProfileInput,
  importProfileSchema,
  importProfileInputSchema,
  importProfileNameSchema,
} from '@mintyflow/contracts';
import { AuthGuard } from './access.js';
import { Database } from './database.js';

import {
  Portfolio,
  PortfolioRead,
  PortfolioWrite,
  type ReadPortfolioRequest,
  type WritePortfolioRequest,
} from './portfolio-request.js';

@Controller('api/portfolios/:portfolioId/import-profiles')
@UseGuards(AuthGuard)
export class ImportProfilesController {
  constructor(private readonly db: Database) {}

  @Get()
  @PortfolioRead()
  async list(@Portfolio() ctx: ReadPortfolioRequest): Promise<ImportProfile[]> {
    if (ctx.role === 'VIEWER' || ctx.archived) throw new ForbiddenException();
    const rows = await this.db.importProfile.findMany({
      where: { portfolioId: ctx.portfolioId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) =>
      importProfileSchema.parse({ id: row.id, name: row.name, accountId: row.accountId, settings: row.settings }),
    );
  }
  @Post()
  @PortfolioWrite()
  async create(@Portfolio() ctx: WritePortfolioRequest, @Body() input: ImportProfileInput): Promise<ImportProfile> {
    const body = importProfileInputSchema.safeParse(input).data;
    if (!body) throw new BadRequestException();
    const { tx, portfolioId } = ctx;
    if (
      body.accountId &&
      !(await tx.account.findFirst({
        where: { id: body.accountId, archivedOn: null, type: { portfolioId } },
        select: { id: true },
      }))
    )
      throw new NotFoundException();
    const { id } = await tx.importProfile.create({ data: { portfolioId, ...body, settings: body.settings } });
    ctx.declareAudit({ category: 'exchange', action: 'importProfile.create', entityId: id });
    return { id, ...body };
  }
  @Post(':id')
  @PortfolioWrite()
  async update(
    @Portfolio() ctx: WritePortfolioRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: { name: string },
  ): Promise<ImportProfile> {
    const name = importProfileNameSchema.safeParse(input).data?.name;
    if (!name) throw new BadRequestException();
    const row = await ctx.tx.importProfile.findFirst({ where: { id, portfolioId: ctx.portfolioId } });
    if (!row) throw new NotFoundException();
    await ctx.tx.importProfile.update({ where: { id }, data: { name } });
    ctx.declareAudit({ category: 'exchange', action: 'importProfile.update', entityId: id });
    return importProfileSchema.parse({ id, name, accountId: row.accountId, settings: row.settings });
  }
  @Post(':id/remove')
  @HttpCode(204)
  @PortfolioWrite()
  async remove(@Portfolio() ctx: WritePortfolioRequest, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    const result = await ctx.tx.importProfile.deleteMany({ where: { id, portfolioId: ctx.portfolioId } });
    if (!result.count) throw new NotFoundException();
    ctx.declareAudit({ category: 'exchange', action: 'importProfile.remove', entityId: id });
  }
}
