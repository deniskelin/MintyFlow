import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminDemoQuery } from '@mintyflow/contracts';
import { Access, AuthGuard } from '../access.js';
import { clientOf } from '../audit.js';
import { DemoService } from './service.js';
import { demoCookie, demoCookieOptions, demoTokenFromCookie } from './shared.js';

@Controller('api/demo')
@UseGuards(AuthGuard)
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  @Get('session')
  async session(@Headers('cookie') cookie: string | undefined, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Vary', 'Cookie');
    const result = await this.demo.session(cookie);
    if (!result.active && demoTokenFromCookie(cookie)) res.clearCookie(demoCookie, demoCookieOptions);
    return result;
  }

  @Post('start')
  @HttpCode(200)
  async start(
    @Headers('cookie') cookie: string | undefined,
    @Body() body: { fixture?: string } | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Vary', 'Cookie');
    const result = await this.demo.start(cookie, body);
    res.cookie(demoCookie, result.token, {
      ...demoCookieOptions,
      expires: new Date(result.view.expiresAt),
    });
    return result.view;
  }

  @Post('reset')
  @HttpCode(200)
  async reset(
    @Headers('cookie') cookie: string | undefined,
    @Body() body: { expectedSessionId: string; fixture?: string } | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Vary', 'Cookie');
    const result = await this.demo.reset(cookie, body);
    res.cookie(demoCookie, result.token, {
      ...demoCookieOptions,
      expires: new Date(result.view.expiresAt),
    });
    return result.view;
  }

  @Post('end')
  @HttpCode(204)
  async end(
    @Headers('cookie') cookie: string | undefined,
    @Body() body: { expectedSessionId: string } | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.demo.end(cookie, body);
    res.clearCookie(demoCookie, demoCookieOptions);
  }
}

@Controller('api/admin/demo-sessions')
@UseGuards(AuthGuard)
export class DemoAdminController {
  constructor(
    private readonly demo: DemoService,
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

  @Get()
  async list(@Headers('cookie') cookie: string, @Query() query: AdminDemoQuery) {
    await this.requireAdmin(cookie);
    return this.demo.adminList(query);
  }

  @Post(':id/terminate')
  @HttpCode(204)
  async terminate(
    @Headers('cookie') cookie: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const session = await this.confirmAdmin(cookie, body);
    await this.demo.terminate(id, session.userId, clientOf(req));
  }

  @Post('cleanup')
  async cleanup(@Headers('cookie') cookie: string, @Body() body: unknown, @Req() req: Request) {
    const session = await this.confirmAdmin(cookie, body);
    return this.demo.cleanupByAdmin(session.userId, clientOf(req));
  }
}
