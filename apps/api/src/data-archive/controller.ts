import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createReadStream } from 'node:fs';
import type { Request, Response } from 'express';
import type {
  DataArchiveConfirmInput,
  DataArchiveExportInput,
} from '@mintyflow/contracts';
import { Access, AuthGuard } from '../access.js';
import { DataArchiveService } from './service.js';

@Controller('api/account/data-archive')
@UseGuards(AuthGuard)
export class DataArchiveController {
  constructor(
    private readonly service: DataArchiveService,
    private readonly access: Access,
  ) {}

  @Post('exports')
  async createExport(
    @Headers('cookie') cookie: string,
    @Body() input: DataArchiveExportInput,
  ) {
    const { userId } = await this.access.require(cookie);
    return this.service.createExport(userId, input);
  }

  @Get('exports/:jobId')
  async getExport(@Headers('cookie') cookie: string, @Param('jobId', ParseUUIDPipe) jobId: string) {
    const { userId } = await this.access.require(cookie);
    return this.service.getExportJob(userId, jobId);
  }

  @Get('exports/:jobId/download')
  async downloadExport(
    @Headers('cookie') cookie: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Res() response: Response,
  ) {
    const { userId } = await this.access.require(cookie);
    const file = await this.service.getExportDownload(userId, jobId);
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader('Content-Length', String(file.size));
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.fileName.replace(/["\\\r\n]/g, '_')}"`,
    );
    response.setHeader('Cache-Control', 'no-store');
    createReadStream(file.path).pipe(response);
  }

  @Delete('exports/:jobId')
  @HttpCode(204)
  async cancelExport(@Headers('cookie') cookie: string, @Param('jobId', ParseUUIDPipe) jobId: string) {
    const { userId } = await this.access.require(cookie);
    await this.service.cancelExport(userId, jobId);
  }

  @Post('imports/preview')
  async previewImport(@Headers('cookie') cookie: string, @Req() request: Request) {
    const { userId } = await this.access.require(cookie);
    const body: unknown = request.body;
    if (!Buffer.isBuffer(body)) {
      // Empty requests or a non-binary content type are invalid archive uploads.
      throw new BadRequestException({ code: 'EMPTY_ARCHIVE' });
    }
    return this.service.previewImport(userId, body);
  }

  @Post('imports/confirm')
  async confirmImport(
    @Headers('cookie') cookie: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() input: DataArchiveConfirmInput,
  ) {
    const session = await this.access.confirm(cookie, input);
    return this.service.confirmImport(session.userId, input, idempotencyKey);
  }

  @Get('imports/:jobId')
  async getImport(@Headers('cookie') cookie: string, @Param('jobId', ParseUUIDPipe) jobId: string) {
    const { userId } = await this.access.require(cookie);
    return this.service.getImportJob(userId, jobId);
  }

  @Post('imports/:jobId/resume')
  async resumeImport(
    @Headers('cookie') cookie: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    const { userId } = await this.access.require(cookie);
    return this.service.resumeImport(userId, jobId, idempotencyKey);
  }

  @Delete('imports/:jobId')
  @HttpCode(204)
  async cancelImport(@Headers('cookie') cookie: string, @Param('jobId', ParseUUIDPipe) jobId: string) {
    const { userId } = await this.access.require(cookie);
    await this.service.cancelImport(userId, jobId);
  }
}
