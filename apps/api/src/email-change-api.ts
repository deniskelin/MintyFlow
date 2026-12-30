import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Headers,
  HttpCode,
  HttpException,
  Post,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { EmailChangeConfirmInput, EmailChangeRequestInput } from '@mintyflow/contracts';
import { Access, AuthGuard } from './access.js';
import { clientOf } from './audit.js';
import { Database } from './database.js';
import { emailChangeService } from './email-change.js';
import { smtp } from './email-transport.js';

@Controller('api/auth/email')
@UseGuards(AuthGuard)
export class EmailChangeController {
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  @Post('request')
  @HttpCode(200)
  async request(@Headers('cookie') cookie: string, @Body() body: EmailChangeRequestInput, @Req() req: Request) {
    const session = await this.access.confirm(cookie, body, clientOf(req));
    this.access.limit('email-change:' + session.userId);
    const result = await emailChangeService(this.db, smtp(process.env)).request(session.userId, body.email);
    if (result === 'unavailable') throw new ServiceUnavailableException('Отправка почты не настроена.');
    if (result === 'rateLimited') throw new HttpException('Повторите через минуту', 429);
    if (result === 'unchanged') throw new BadRequestException('Новый адрес совпадает с текущим.');
    if (result === 'noEmail') throw new ConflictException('Сначала задайте email и пароль.');
    if (result === 'taken') throw new ConflictException('Этот email уже занят.');
    if (result === 'inactive' || result === 'invalid') throw new BadRequestException();
    return result;
  }

  @Post('confirm')
  @HttpCode(200)
  async confirm(@Headers('cookie') cookie: string, @Body() body: EmailChangeConfirmInput, @Req() req: Request) {
    const { userId } = await this.access.require(cookie, clientOf(req));
    this.access.limit('email-change-confirm:' + userId);
    const result = await emailChangeService(this.db, null).confirm(userId, body.code, clientOf(req));
    if (result === 'invalid') throw new BadRequestException('Неверный или просроченный код.');
    if (result === 'taken') throw new ConflictException('Этот email уже занят.');
    if (result === 'inactive') throw new BadRequestException();
    return result;
  }
}
