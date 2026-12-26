import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { createTransport } from 'nodemailer';
import { emailInputSchema, emailKinds, emailLabels, type EmailKind } from '@mintyflow/contracts';
import { Access, AuthGuard, tokenHash } from './access.js';
import { Database } from './database.js';
import { accessible } from './portfolio-access.js';
import { portfolioDeliveries } from './telegram-delivery.js';
import { mergeEvents } from './telegram-config.js';
import { todayIn } from './timezone.js';

export function smtp(env: NodeJS.ProcessEnv) {
  const { SMTP_HOST: host, SMTP_FROM: from, SMTP_USER: user, SMTP_PASSWORD: pass } = env;
  const port = Number(env.SMTP_PORT || 465);
  if (!host || !from || !!user !== !!pass || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  const transport = createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: true,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    ...(user && pass ? { auth: { user, pass } } : {}),
  });
  return async (to: string, text: string) => {
    if (!/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(to)) throw new Error('Invalid recipient');
    await transport.sendMail({ from, to: { name: '', address: to }, subject: 'MintyFlow', text });
  };
}
type Send = NonNullable<ReturnType<typeof smtp>>;
export async function deliver(
  db: Database,
  send: Send,
  userId: string,
  portfolioId: string,
  kind: EmailKind,
  day: string,
) {
  const key = [userId, portfolioId, kind, day].join(':');
  const claim = await db.emailReceipt.createMany({ data: [{ key, userId }], skipDuplicates: true });
  if (!claim.count) return;
  try {
    const settings = await db.emailAlerts.findFirst({
      where: { userId, verified: true, events: { has: kind }, user: { status: 'ACTIVE' } },
      select: { address: true, user: { select: { email: true } } },
    });
    const portfolio = await db.portfolio.findFirst({
      where: { ...accessible(userId), id: portfolioId, archived: false },
      select: { name: true },
    });
    if (settings && settings.address === settings.user.email && portfolio) {
      await send(settings.address, emailLabels[kind] + ' · «' + portfolio.name + '»');
      return;
    }
  } catch {
    Logger.warn('Не удалось отправить уведомление по почте', 'Email');
  }
  await db.emailReceipt.deleteMany({ where: { key } });
}

async function scan(db: Database, send: Send) {
  const now = new Date();
  await db.emailReceipt.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 7 * 86400000) } } });
  const users = await db.emailAlerts.findMany({
    where: { verified: true, events: { isEmpty: false }, user: { status: 'ACTIVE' } },
    include: { user: { select: { timezone: true } } },
  });
  for (const { userId, events, user } of users) {
    const day = todayIn(user.timezone, now);
    const selected = mergeEvents();
    for (const kind of emailKinds) selected[kind].enabled = events.includes(kind);
    const portfolios = await db.portfolio.findMany({
      where: { ...accessible(userId), archived: false },
      select: { id: true, name: true },
    });
    for (const portfolio of portfolios) {
      try {
        const rows = await db.$transaction(
          (tx) => portfolioDeliveries(tx, userId, '', portfolio, selected, day, false),
          { timeout: 20000 },
        );
        for (const kind of emailKinds)
          if (rows.some((r) => r.kind === kind)) await deliver(db, send, userId, portfolio.id, kind, day);
      } catch {
        Logger.warn('Не удалось проверить события портфеля', 'Email');
      }
    }
  }
}

@Controller('api/email-alerts')
@UseGuards(AuthGuard)
export class EmailController {
  private readonly send = smtp(process.env);
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}
  onModuleInit() {
    const send = this.send;
    if (!send) return;
    this.timer = setInterval(
      () => {
        if (this.running) return;
        this.running = true;
        void scan(this.db, send)
          .catch(() => Logger.warn('Не удалось проверить уведомления', 'Email'))
          .finally(() => {
            this.running = false;
          });
      },
      15 * 60 * 1000,
    );
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async view(userId: string, email: string | null) {
    const row = await this.db.emailAlerts.findUnique({ where: { userId } });
    const verified = !!row?.verified && row.address === email;
    return {
      available: !!this.send && !!email,
      verified,
      events: verified ? emailKinds.filter((k) => row.events.includes(k)) : [],
    };
  }
  @Get()
  async get(@Headers('cookie') cookie: string) {
    const { userId, user } = await this.access.require(cookie);
    return this.view(userId, user.email);
  }
  @Post()
  @HttpCode(200)
  async save(@Headers('cookie') cookie: string, @Body() raw: unknown) {
    const {
      userId,
      user: { email },
    } = await this.access.require(cookie);
    const result = emailInputSchema.safeParse(raw);
    if (!email || !result.success) throw new BadRequestException();
    const input = result.data;
    if (input.action === 'save' && !input.events.length) {
      await this.db.emailAlerts.deleteMany({ where: { userId } });
      return this.view(userId, email);
    }
    if (!this.send) throw new ServiceUnavailableException();
    if (input.action === 'request') {
      this.access.limit('email-request:' + userId, 1);
      const code = String(randomInt(10000000, 100000000));
      const data = {
        address: email,
        challenge: tokenHash(code),
        expires: new Date(Date.now() + 600000),
        verified: false,
        events: [],
      };
      await this.db.emailAlerts.upsert({ where: { userId }, create: { userId, ...data }, update: data });
      try {
        await this.send(
          email,
          'Код подтверждения почты MintyFlow — ' +
            code +
            '. Действует 10 минут. Если вы не запрашивали код, проигнорируйте письмо.',
        );
      } catch {
        throw new ServiceUnavailableException();
      }
    } else {
      this.access.limit('email-confirm:' + userId, 5);
      const saved = await this.db.emailAlerts.updateMany({
        where: {
          userId,
          address: email,
          OR: [{ verified: true }, { challenge: tokenHash(input.code ?? ''), expires: { gt: new Date() } }],
        },
        data: { verified: true, challenge: null, expires: null, events: [...new Set(input.events)] },
      });
      if (!saved.count) throw new BadRequestException('Код недействителен');
    }
    return this.view(userId, email);
  }
}
