import { ChannelWorker } from './email-queue.js';
import { ConnectionsController } from './email-api.js';
import { EmailChangeController } from './email-change-api.js';
import { publishCenterDigest } from './notification-digest-center.js';
import { publishExternalDigest } from './notification-digest-external.js';
import {
  DIGEST_PUBLISH,
  NotificationDigestScheduler,
  type DigestPublish,
} from './notification-digest-scheduler.js';
import { NotificationNewsService } from './notification-news-service.js';
import { FinancialNotificationScheduler } from './financial-notification-scheduler.js';
import { DebtStrategiesController } from './debt-strategies.js';
import 'reflect-metadata';
import { json, raw, Router, type Response } from 'express';
import { DataArchiveController } from './data-archive/controller.js';
import { DataArchiveService } from './data-archive/service.js';
import { archiveConfig } from './data-archive/store.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Controller, Get, Header, Module, ServiceUnavailableException } from '@nestjs/common';
import { APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import { PlanReadInterceptor } from './plan-read.js';
import { ContractsInterceptor } from './contracts.js';
import { PortfolioProjectionController } from './portfolio-projection.js';
import { PortfolioRequestInterceptor } from './portfolio-request-interceptor.js';
import { Database } from './database.js';
import { AuthController } from './auth.js';
import { Access } from './access.js';
import { DemoController, DemoAdminController } from './demo/controller.js';
import { DemoService } from './demo/service.js';
import { DemoAccessInterceptor } from './demo/access-interceptor.js';
import { SecurityController } from './security.js';
import { PasskeysController } from './passkeys.js';
import { DevicesController } from './devices.js';
import { PortfoliosController } from './portfolios.js';
import { SharingController } from './sharing.js';
import { AccountsController } from './accounts.js';
import { BanksController } from './banks.js';
import { LifecycleController } from './lifecycle.js';
import { OperationsController } from './operations.js';
import { TransfersController } from './transfers.js';
import { ToolsController } from './operation-tools.js';
import { CreditController } from './credit/index.js';
import { CalendarController } from './calendar.js';
import { SeriesController } from './series/index.js';
import { SubscriptionsController } from './subscriptions.js';
import { ExchangeController } from './exchange.js';
import { ImportProfilesController } from './import-profiles.js';
import { ImportRulesController } from './import-rules.js';
import { AnalyticsController } from './analytics.js';
import { LoanPrepaymentController } from './loan-prepayment.js';
import { LoanPlanController } from './loan-plan.js';
import { ScenariosController } from './scenarios.js';
import { EnvelopesController } from './envelopes.js';
import { PurchaseController } from './purchase.js';
import { GoalsController } from './goals.js';
import { FamilyContributionsController } from './family-contributions.js';
import { MovesController } from './moves.js';
import { GapRepairController } from './gap-repair.js';
import { HistoryController } from './history.js';
import { SnapshotsController } from './snapshots.js';
import { SystemNotificationsController } from './system-notifications-controller.js';
import { NotificationsController } from './notifications.js';
import { NotificationDeliveriesController } from './notification-deliveries.js';
import { NotificationSettingsController, NotificationChannelsController } from './notification-settings.js';
import { TelegramController } from './telegram.js';
import { TelegramInternalController } from './telegram-internal.js';
import { TelegramAuthController } from './telegram-auth.js';
import { DangerController } from './danger.js';
import { LegacyAdminController } from './admin-legacy.js';
import { AdminPanelController, AuditController } from './admin.js';
import { withAuditContext } from './audit.js';

const version = readFileSync(resolve(__dirname, '../../../version.txt'), 'utf8').trim();

@Controller('api')
class HealthController {
  constructor(private readonly db: Database) {}

  @Get('health')
  @Header('Cache-Control', 'no-store')
  async check() {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'ok', version };
    } catch {
      throw new ServiceUnavailableException({ status: 'unavailable', database: 'error', version });
    }
  }
}

@Module({
  controllers: [
    HealthController,
    AuthController,
    EmailChangeController,
    SecurityController,
    PasskeysController,
    DevicesController,
    PortfoliosController,
    PortfolioProjectionController,
    SharingController,
    AccountsController,
    BanksController,
    LifecycleController,
    OperationsController,
    TransfersController,
    ToolsController,
    CreditController,
    CalendarController,
    SeriesController,
    SubscriptionsController,
    HistoryController,
    MovesController,
    GapRepairController,
    AnalyticsController,
    SnapshotsController,
    LoanPlanController,
    LoanPrepaymentController,
    DebtStrategiesController,
    ScenariosController,
    EnvelopesController,
    PurchaseController,
    GoalsController,
    FamilyContributionsController,
    ExchangeController,
    ImportProfilesController,
    ImportRulesController,
    NotificationsController,
    SystemNotificationsController,
    NotificationDeliveriesController,
    NotificationSettingsController,
    ConnectionsController,
    NotificationChannelsController,
    TelegramController,
    TelegramInternalController,
    TelegramAuthController,
    DangerController,
    LegacyAdminController,
    AdminPanelController,
    AuditController,
    DataArchiveController,
    DemoController,
    DemoAdminController,
  ],
  providers: [
    ChannelWorker,
    FinancialNotificationScheduler,
    NotificationNewsService,
    NotificationDigestScheduler,
    {
      provide: DIGEST_PUBLISH,
      useValue: ((tx, ref) =>
        ref.channel === 'center'
          ? publishCenterDigest(tx, ref)
          : publishExternalDigest(tx, ref)) satisfies DigestPublish,
    },
    Database,
    Access,
    DataArchiveService,
    DemoService,
    { provide: APP_INTERCEPTOR, useClass: ContractsInterceptor },
    { provide: APP_INTERCEPTOR, useClass: DemoAccessInterceptor },
    { provide: APP_INTERCEPTOR, useClass: PlanReadInterceptor },
    { provide: APP_INTERCEPTOR, useClass: PortfolioRequestInterceptor },
  ],
})
class AppModule {}

async function start() {
  const app = await NestFactory.create(AppModule);
  app.use((_req: unknown, res: Response, next: () => void) => {
    res.set({
      'Strict-Transport-Security': 'max-age=31536000',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    withAuditContext(next);
  });
  // A 1,200-row schedule with contract history can exceed the default 100 KiB.
  const loans = Router();
  loans.post(['/preview', '/apply'], json({ limit: '512kb' }));
  app.use('/api/portfolios/:portfolioId/loans/:id', loans);
  app.use(
    '/api/account/data-archive/imports/preview',
    raw({ type: () => true, limit: archiveConfig().maxZipBytes }),
  );
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT || 3000), '0.0.0.0');
}

void start();
