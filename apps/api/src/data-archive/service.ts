import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import {
  dataArchiveDecisionsParsedSchema,
  dataArchiveImportPreviewSchema,
  dataArchiveJobSchema,
  type DataArchiveConfirmInput,
  type DataArchiveDecisions,
  type DataArchiveExportInput,
  type DataArchiveJob,
  type DataArchiveStagePortfolio,
} from '@mintyflow/contracts';
import { Access, newToken, tokenHash } from '../access.js';
import { audit } from '../audit.js';
import { notifySystem } from '../system-notifications.js';
import { Database } from '../database.js';
import type { DataArchiveJobStatus, Prisma } from '../generated/prisma/client.js';
import {
  beginSyncCommand,
  cachedSyncCommand,
  completeSyncCommand,
  type SyncCommandContext,
} from '../sync-command.js';
import { writePortfolio } from '../portfolio-write.js';
import {
  applyPortfolioTx,
  archivePolicyFor,
  currentProfileHashFor,
  ImportApplyError,
  applyProfileTx,
} from './apply.js';
import { canonicalHash, sha256Hex } from './canonical.js';
import { collectPortfolioStage, profileContentHash, writeExportArchive } from './exports.js';
import {
  ArchiveValidationError,
  computePreview,
  normalizeArchive,
  parseArchive,
  type NormalizedArchive,
} from './imports.js';
import {
  archiveConfig,
  archiveFileExists,
  ensureArchiveDir,
  newStorageRelative,
  readArchiveFile,
  removeArchiveDir,
  removeArchivePath,
  removeOrphanArchiveDirs,
  storagePath,
  writeArchiveFile,
} from './store.js';
import { accessible } from '../portfolio-access.js';

type JobWithItems = Prisma.DataArchiveJobGetPayload<{ include: { items: true } }>;

const instanceId = `${process.pid}-${randomUUID().slice(0, 8)}`;
// Каталоги заданий создаются до записи строки в БД (previewImport), поэтому
// осиротевшие каталоги удаляем с небольшим запасом времени.
const orphanArchiveGraceMs = 60_000;

type StoredStaging = {
  archive: {
    manifest: NormalizedArchive['manifest'];
    profile: NormalizedArchive['profile'];
    portfolios: Record<string, DataArchiveStagePortfolio>;
    skipped: NormalizedArchive['skipped'];
    omitted: NormalizedArchive['omitted'];
  };
};

function jobView(job: JobWithItems): DataArchiveJob {
  return dataArchiveJobSchema.parse({
    id: job.id,
    kind: job.kind,
    status: job.status,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
    expiresAt: job.expiresAt ? job.expiresAt.toISOString() : null,
    fileName: job.fileName,
    fileSize: job.fileSize === null ? null : String(job.fileSize),
    archiveSha256: job.archiveSha256,
    operationPeriod:
      job.operationPeriod && typeof job.operationPeriod === 'object'
        ? (job.operationPeriod as { from: string | null; to: string | null })
        : null,
    errorCode: job.errorCode,
    result: job.result ?? null,
    preview: job.preview ? (dataArchiveImportPreviewSchema.safeParse(job.preview).data ?? null) : null,
    items: job.items.map((item) => ({
      targetKey: item.targetKey,
      kind: item.kind,
      portfolioId: item.portfolioId,
      state: item.state,
      attemptNo: item.attemptNo,
      errorCode: item.errorCode,
      result: item.result ?? null,
    })),
  });
}

function safeErrorCode(error: unknown): string {
  if (error instanceof ArchiveValidationError) return error.code;
  if (error instanceof ImportApplyError) return error.code;
  if (error instanceof Error) {
    if ((error as { code?: unknown }).code === 'P2002') return 'UNIQUE_COLLISION';
    if (error.name === 'PrismaClientKnownRequestError') return 'DATABASE';
    if (error.message === 'UNIQUE_COLLISION' || error.message.includes('P2002')) return 'UNIQUE_COLLISION';
    if (
      /^(?:ZIP_|MANIFEST_|CHECKSUMS_|ARCHIVE_|UNSUPPORTED_|PROFILE_|AUDIT_|OPERATIONS_|PORTFOLIO_|ACCOUNTS_|CATEGORIES_|BUDGET_|PLANNING_|SERIES_|ENVELOPE_|TEMPLATE_|GOAL_|IMPORT_|FX_|CREDIT_|STATEMENTS|LOAN_|SCENARIO_|SNAPSHOT_|FAMILY_|OPERATION_|SPLIT_|PAYMENT_|TYPE_|ACCOUNT_|CATEGORY_|REFUND_|SERIES_)/.test(
        error.message,
      )
    )
      return error.message;
  }
  return 'INTERNAL_ERROR';
}

function isClientValidationCode(code: string) {
  return /^(?:ZIP_|MANIFEST_|CHECKSUMS_|ARCHIVE_|UNSUPPORTED_|PROFILE_|AUDIT_|OPERATIONS_FILE|PORTFOLIO_FILE|ACCOUNTS_FILE|CATEGORIES_FILE|BUDGET_FILE|PLANNING_FILE|SERIES_FILE)/.test(
    code,
  );
}

@Injectable()
export class DataArchiveService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DataArchiveService.name);
  private timer?: NodeJS.Timeout;
  private readonly running = new Set<string>();
  private stopped = false;

  constructor(
    private readonly db: Database,
    private readonly access: Access,
  ) {}

  onModuleInit() {
    const config = archiveConfig();
    const interval = Math.min(60000, Math.max(500, Math.floor(config.previewTtlMs / 2)));
    this.timer = setInterval(() => {
      void this.cleanup().catch((error) =>
        this.logger.error('Не удалось очистить старые архивы данных.', safeErrorCode(error)),
      );
    }, interval);
    this.timer.unref();
    void this.recover().catch((error) =>
      this.logger.error('Не удалось восстановить задания архива данных.', safeErrorCode(error)),
    );
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  private async recover() {
    await ensureArchiveDir();
    const runningExports = await this.db.dataArchiveJob.findMany({
      where: { kind: 'EXPORT', status: 'RUNNING' },
    });
    for (const job of runningExports) {
      await removeArchivePath(job.archivePath);
      await this.db.dataArchiveJob.update({
        where: { id: job.id },
        data: { status: 'INTERRUPTED', errorCode: 'INTERRUPTED', leaseOwner: null, leaseUntil: null },
      });
    }
    const applying = await this.db.dataArchiveJob.findMany({
      where: { kind: 'IMPORT', status: 'APPLYING' },
    });
    for (const job of applying) {
      await this.db.dataArchiveJob.update({
        where: { id: job.id },
        data: { status: 'INTERRUPTED', leaseOwner: null, leaseUntil: null },
      });
    }
    await this.expireMissingArchiveFiles();
    const queued = await this.db.dataArchiveJob.findMany({ where: { kind: 'EXPORT', status: 'QUEUED' } });
    for (const job of queued) {
      if (!this.stopped) void this.runExportJob(job.id);
    }
    await this.cleanup();
  }

  // Закрывает задание и его незавершённые элементы, удаляет файлы и каталоги.
  // Возвращает false, если задание уже сменило статус в параллельном запросе.
  private async expireArchiveJob(
    job: { id: string; archivePath: string | null; stagingPath: string | null },
    reason: 'expired' | 'files_missing',
    expectedStatuses: readonly DataArchiveJobStatus[],
    now = new Date(),
  ) {
    const config = archiveConfig();
    const expired = await this.db.$transaction(async (tx) => {
      const changed = await tx.dataArchiveJob.updateMany({
        where: { id: job.id, status: { in: [...expectedStatuses] } },
        data: {
          status: 'EXPIRED',
          errorCode: 'EXPIRED',
          archivePath: null,
          stagingPath: null,
          leaseOwner: null,
          leaseUntil: null,
          expiresAt: new Date(now.getTime() + config.retentionMs),
        },
      });
      if (!changed.count) return false;
      await tx.dataArchiveItem.updateMany({
        where: { jobId: job.id, state: { in: ['PENDING', 'RUNNING'] } },
        data: {
          state: 'SKIPPED',
          result: { reason },
          errorCode: reason === 'files_missing' ? 'FILES_MISSING' : 'EXPIRED',
        },
      });
      return true;
    });
    if (!expired) return false;
    await removeArchivePath(job.archivePath);
    await removeArchivePath(job.stagingPath);
    await removeArchiveDir(`imports/${job.id}`);
    await removeArchiveDir(`exports/${job.id}`);
    return true;
  }

  // После пересоздания контейнера или восстановления БД файлы в tmpfs/архиве
  // могут отсутствовать. Задания с потерянными файлами закрываем, чтобы не
  // оставлять пользователю заведомо нерабочие экспорт и импорт.
  private async expireMissingArchiveFiles() {
    const now = new Date();
    const jobs = await this.db.dataArchiveJob.findMany({
      where: { OR: [{ archivePath: { not: null } }, { stagingPath: { not: null } }] },
      select: { id: true, kind: true, status: true, archivePath: true, stagingPath: true },
    });
    for (const job of jobs) {
      const needsFiles =
        job.kind === 'EXPORT'
          ? job.status === 'READY'
          : ['AWAITING_CONFIRM', 'APPLYING', 'INTERRUPTED', 'PARTIAL', 'FAILED'].includes(job.status);
      if (!needsFiles) continue;
      const missing =
        (job.archivePath !== null && !(await archiveFileExists(job.archivePath))) ||
        (job.stagingPath !== null && !(await archiveFileExists(job.stagingPath)));
      if (!missing) continue;
      const expectedStatuses: DataArchiveJobStatus[] =
        job.kind === 'EXPORT' ? ['READY'] : ['AWAITING_CONFIRM', 'APPLYING', 'INTERRUPTED', 'PARTIAL', 'FAILED'];
      await this.expireArchiveJob(job, 'files_missing', expectedStatuses, now);
    }
  }

  async cleanup() {
    const config = archiveConfig();
    const now = new Date();
    const awaiting = await this.db.dataArchiveJob.findMany({
      where: { status: 'AWAITING_CONFIRM', previewExpiresAt: { lte: now } },
      include: { items: true },
    });
    for (const job of awaiting) await this.expireArchiveJob(job, 'expired', ['AWAITING_CONFIRM'], now);
    const ready = await this.db.dataArchiveJob.findMany({
      where: { kind: 'EXPORT', status: 'READY', expiresAt: { lte: now } },
    });
    for (const job of ready) await this.expireArchiveJob(job, 'expired', ['READY'], now);
    const staleInterrupted = await this.db.dataArchiveJob.findMany({
      where: {
        kind: 'IMPORT',
        status: { in: ['INTERRUPTED', 'PARTIAL', 'FAILED'] },
        createdAt: { lte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
        OR: [{ archivePath: { not: null } }, { stagingPath: { not: null } }],
      },
    });
    for (const job of staleInterrupted)
      await this.expireArchiveJob(job, 'expired', ['INTERRUPTED', 'PARTIAL', 'FAILED'], now);
    const terminal: ApplyingStatus[] = [
      'SUCCEEDED',
      'PARTIAL',
      'CONFLICT',
      'FAILED',
      'CANCELLED',
      'EXPIRED',
      'INTERRUPTED',
    ];
    const stale = await this.db.dataArchiveJob.findMany({
      where: {
        OR: [
          { status: { in: terminal }, updatedAt: { lte: new Date(now.getTime() - config.retentionMs) } },
          { status: 'READY', updatedAt: { lte: new Date(now.getTime() - config.retentionMs) } },
        ],
      },
    });
    for (const job of stale) {
      await removeArchivePath(job.archivePath);
      await removeArchivePath(job.stagingPath);
      await removeArchiveDir(`imports/${job.id}`);
      await removeArchiveDir(`exports/${job.id}`);
      await this.db.syncCommand
        .deleteMany({ where: { userId: job.userId, key: { startsWith: `${job.id}:` } } })
        .catch(() => undefined);
      await this.db.dataArchiveJob.delete({ where: { id: job.id } }).catch(() => undefined);
    }
    const knownJobs = new Set(
      (await this.db.dataArchiveJob.findMany({ select: { id: true } })).map((job) => job.id),
    );
    const olderThan = new Date(now.getTime() - orphanArchiveGraceMs);
    await removeOrphanArchiveDirs('imports', knownJobs, olderThan);
    await removeOrphanArchiveDirs('exports', knownJobs, olderThan);
  }

  async createExport(userId: string, input: DataArchiveExportInput): Promise<DataArchiveJob> {
    if ((input.from === null) !== (input.to === null)) throw new BadRequestException({ code: 'PERIOD' });
    if (input.from !== null && input.to !== null && input.from > input.to)
      throw new BadRequestException({ code: 'PERIOD' });
    const active = await this.db.dataArchiveJob.count({
      where: { userId, kind: 'EXPORT', status: { in: ['QUEUED', 'RUNNING'] } },
    });
    if (active >= 3) throw new ConflictException({ code: 'TOO_MANY_EXPORTS' });
    await ensureArchiveDir();
    const id = randomUUID();
    const now = new Date();
    const fileName = `mintyflow-data-${now
      .toISOString()
      .slice(0, 10)}-${now.toISOString().slice(11, 16).replace(':', '-')}.zip`;
    const job = await this.db.dataArchiveJob.create({
      data: {
        id,
        userId,
        kind: 'EXPORT',
        status: 'QUEUED',
        formatVersion: 1,
        operationPeriod: { from: input.from, to: input.to },
        fileName,
        archivePath: newStorageRelative(`exports/${id}`, '.zip'),
        params: { from: input.from, to: input.to },
      },
      include: { items: true },
    });
    void this.runExportJob(job.id);
    return jobView(job);
  }

  async getExportJob(userId: string, jobId: string): Promise<DataArchiveJob> {
    const job = await this.db.dataArchiveJob.findFirst({
      where: { id: jobId, userId, kind: 'EXPORT' },
      include: { items: true },
    });
    if (!job) throw new NotFoundException();
    if (job.status === 'READY' && job.expiresAt && job.expiresAt.getTime() <= Date.now()) {
      await this.expireArchiveJob(job, 'expired', ['READY']);
      const updated = await this.db.dataArchiveJob.findUniqueOrThrow({
        where: { id: job.id },
        include: { items: true },
      });
      return jobView(updated);
    }
    return jobView(job);
  }

  async getExportDownload(userId: string, jobId: string) {
    const job = await this.db.dataArchiveJob.findFirst({
      where: { id: jobId, userId, kind: 'EXPORT' },
    });
    if (!job) throw new NotFoundException();
    if (job.status !== 'READY' || !job.archivePath) throw new ConflictException({ code: 'NOT_READY' });
    if (job.expiresAt && job.expiresAt.getTime() <= Date.now()) {
      const expired = await this.expireArchiveJob(job, 'expired', ['READY']);
      throw new ConflictException({ code: expired ? 'EXPIRED' : 'NOT_READY' });
    }
    const path = storagePath(job.archivePath);
    const info = await stat(path).catch(() => null);
    if (!info) throw new NotFoundException();
    return { path, fileName: job.fileName ?? 'mintyflow-data.zip', size: info.size };
  }

  async cancelExport(userId: string, jobId: string): Promise<void> {
    const job = await this.db.dataArchiveJob.findFirst({
      where: { id: jobId, userId, kind: 'EXPORT' },
    });
    if (!job) throw new NotFoundException();
    if (job.status === 'QUEUED') {
      await removeArchivePath(job.archivePath);
      await removeArchiveDir(`exports/${job.id}`);
      await this.db.dataArchiveJob.update({
        where: { id: job.id },
        data: { status: 'CANCELLED', cancelRequested: true, archivePath: null, stagingPath: null },
      });
      return;
    }
    if (job.status === 'RUNNING') {
      await this.db.dataArchiveJob.update({ where: { id: job.id }, data: { cancelRequested: true } });
      return;
    }
    if (job.status === 'READY') {
      await removeArchivePath(job.archivePath);
      await removeArchiveDir(`exports/${job.id}`);
      await this.db.dataArchiveJob.update({
        where: { id: job.id },
        data: { status: 'CANCELLED', cancelRequested: true, archivePath: null, stagingPath: null },
      });
    }
  }

  private async runExportJob(jobId: string) {
    if (this.running.has(jobId) || this.stopped) return;
    this.running.add(jobId);
    try {
      const claimed = await this.db.dataArchiveJob.updateMany({
        where: { id: jobId, kind: 'EXPORT', status: 'QUEUED' },
        data: { status: 'RUNNING', leaseOwner: instanceId, leaseUntil: new Date(Date.now() + 60000) },
      });
      if (!claimed.count) return;
      const job = await this.db.dataArchiveJob.findUniqueOrThrow({ where: { id: jobId } });
      const params = (job.params ?? {}) as { from?: string | null; to?: string | null };
      const period = { from: params.from ?? null, to: params.to ?? null };
      const ticker = setInterval(() => {
        void this.db.dataArchiveJob
          .updateMany({
            where: { id: jobId, leaseOwner: instanceId, status: 'RUNNING' },
            data: { leaseUntil: new Date(Date.now() + 60000) },
          })
          .catch(() => undefined);
      }, 15000);
      ticker.unref();
      try {
        const result = await writeExportArchive(this.db, job.userId, {
          period,
          workRelative: `exports/${jobId}/work`,
          destinationRelative: job.archivePath!,
          fileName: job.fileName ?? 'mintyflow-data.zip',
        });
        const latest = await this.db.dataArchiveJob.findUnique({ where: { id: jobId } });
        if (!latest) {
          // Задание удалено параллельно (сброс или удаление аккаунта): не оставляем файлы.
          await removeArchiveDir(`exports/${jobId}`);
          return;
        }
        if (latest.cancelRequested) {
          await removeArchivePath(job.archivePath);
          await removeArchiveDir(`exports/${jobId}`);
          await this.db.dataArchiveJob.update({
            where: { id: jobId },
            data: {
              status: 'CANCELLED',
              errorCode: 'CANCELLED',
              leaseOwner: null,
              leaseUntil: null,
              expiresAt: new Date(Date.now() + archiveConfig().retentionMs),
            },
          });
          return;
        }
        const expiresAt = new Date(Date.now() + archiveConfig().exportTtlMs);
        const totalRecords = Object.values(result.entityCounts).reduce((sum, value) => sum + value, 0);
        const metadata = {
          from: period.from,
          to: period.to,
          records: totalRecords,
          portfolios: result.portfolioIds.length,
          related: Object.values(result.manifest.relatedOperationCounts).reduce((sum, value) => sum + value, 0),
        };
        await audit(this.db, {
          actorId: job.userId,
          category: 'data',
          action: 'data.export',
          portfolioIds: result.portfolioIds,
          metadata,
        });
        await this.db.$transaction(async (tx) => {
          await tx.dataArchiveJob.update({
            where: { id: jobId, status: 'RUNNING', leaseOwner: instanceId },
            data: {
              status: 'READY',
              archiveSha256: result.sha256,
              fileSize: BigInt(result.fileSize),
              expiresAt,
              errorCode: null,
              leaseOwner: null,
              leaseUntil: null,
              result: {
                entityCounts: result.entityCounts,
                relatedOperationCounts: result.manifest.relatedOperationCounts,
                omittedEntityCounts: result.manifest.omittedEntityCounts,
                importAdvisories: result.manifest.importAdvisories,
                portfolioIds: result.portfolioIds,
              },
            },
          });
          await notifySystem(tx, job.userId, { id: jobId, type: 'archiveExportReady' });
        });
      } finally {
        clearInterval(ticker);
      }
    } catch (error) {
      const failedJob = await this.db.dataArchiveJob.findFirst({
        where: { id: jobId, leaseOwner: instanceId, status: 'RUNNING' },
        select: { archivePath: true },
      });
      if (failedJob) await removeArchivePath(failedJob.archivePath);
      await removeArchiveDir(`exports/${jobId}`);
      await this.db
        .$transaction(async (tx) => {
          const [failed] = await tx.dataArchiveJob.updateManyAndReturn({
            where: { id: jobId, leaseOwner: instanceId, status: { in: ['QUEUED', 'RUNNING'] } },
            select: { userId: true },
            data: {
              status: 'FAILED',
              errorCode: safeErrorCode(error),
              leaseOwner: null,
              leaseUntil: null,
            },
          });
          if (failed) await notifySystem(tx, failed.userId, { type: 'archiveExportFailed', id: jobId });
        })
        .catch(() => undefined);
    } finally {
      this.running.delete(jobId);
    }
  }

  async previewImport(userId: string, buffer: Buffer) {
    const config = archiveConfig();
    if (!buffer.length) throw new BadRequestException({ code: 'EMPTY_ARCHIVE' });
    if (buffer.length > config.maxZipBytes) throw new PayloadTooLargeException({ code: 'ARCHIVE_TOO_LARGE' });
    let staged;
    try {
      staged = parseArchive(buffer);
    } catch (error) {
      if (error instanceof ArchiveValidationError) {
        if (['ZIP_BOMB', 'ZIP_TOO_MANY_ENTRIES', 'ZIP_ENTRY_TOO_LARGE', 'ZIP_TOO_LARGE'].includes(error.code))
          throw new PayloadTooLargeException({ code: error.code });
        if (isClientValidationCode(error.code)) throw new BadRequestException({ code: error.code });
        throw new UnprocessableEntityException({ code: error.code });
      }
      throw error;
    }
    const normalized = normalizeArchive(staged, userId);
    const computed = await computePreview(this.db, userId, normalized);
    const jobId = randomUUID();
    const token = newToken();
    const now = new Date();
    const archivePath = `imports/${jobId}/archive.zip`;
    const stagingPath = `imports/${jobId}/staging.json`;
    const expiresAt = new Date(now.getTime() + config.previewTtlMs);
    const staging: StoredStaging = {
      archive: {
        manifest: normalized.manifest,
        profile: normalized.profile,
        portfolios: Object.fromEntries(normalized.portfolios),
        skipped: normalized.skipped,
        omitted: normalized.omitted,
      },
    };
    try {
      await ensureArchiveDir();
      await writeArchiveFile(archivePath, buffer);
      await writeArchiveFile(stagingPath, JSON.stringify(staging));
    } catch (error) {
      await removeArchiveDir(`imports/${jobId}`);
      throw error;
    }
    try {
      await this.db.$transaction(async (tx) => {
        await tx.dataArchiveJob.create({
          data: {
            id: jobId,
            userId,
            kind: 'IMPORT',
            status: 'AWAITING_CONFIRM',
            formatVersion: normalized.manifest.formatVersion,
            archiveSha256: sha256Hex(buffer),
            archivePath,
            stagingPath,
            operationPeriod: normalized.manifest.operationPeriod,
            preview: computed.preview,
            previewTokenHash: tokenHash(token),
            previewExpiresAt: expiresAt,
            expiresAt,
            params: { profileExpectedHash: computed.profileExpectedHash },
          },
        });
        for (const expectation of computed.expectations) {
          await tx.dataArchiveItem.create({
            data: {
              jobId,
              targetKey: expectation.targetKey,
              kind: expectation.kind,
              portfolioId: expectation.portfolioId,
              state: 'PENDING',
              expectedHash: expectation.expectedHash,
              result: {
                ownership: expectation.ownership,
                state: expectation.state,
                reason: expectation.reason,
                warnings: expectation.warnings,
                collisionCount: expectation.collisions.length,
              },
            },
          });
        }
      });
    } catch (error) {
      await removeArchiveDir(`imports/${jobId}`);
      throw error;
    }
    return {
      jobId,
      token,
      preview: computed.preview,
    };
  }

  async getImportJob(userId: string, jobId: string): Promise<DataArchiveJob> {
    const job = await this.db.dataArchiveJob.findFirst({
      where: { id: jobId, userId, kind: 'IMPORT' },
      include: { items: true },
    });
    if (!job) throw new NotFoundException();
    if (job.status === 'AWAITING_CONFIRM' && job.previewExpiresAt && job.previewExpiresAt.getTime() <= Date.now()) {
      await this.expireArchiveJob(job, 'expired', ['AWAITING_CONFIRM']);
      const updated = await this.db.dataArchiveJob.findUniqueOrThrow({
        where: { id: job.id },
        include: { items: true },
      });
      return jobView(updated);
    }
    return jobView(job);
  }

  private normalizeDecisions(input: DataArchiveConfirmInput['decisions']): DataArchiveDecisions {
    return dataArchiveDecisionsParsedSchema.parse({
      defaultPolicy: input.defaultPolicy ?? 'KEEP',
      portfolios: input.portfolios ?? {},
      records: input.records ?? [],
      profile: input.profile ?? 'APPLY',
    });
  }

  private async preflight(userId: string, job: JobWithItems, decisions: DataArchiveDecisions): Promise<void> {
    for (const item of job.items) {
      if (item.state !== 'PENDING') continue;
      if (item.kind === 'PORTFOLIO') {
        const portfolioId = item.portfolioId!;
        if (archivePolicyFor(decisions, portfolioId) === 'EXCLUDE') continue;
        if (item.expectedHash === null) {
          const exists = await this.db.portfolio.findUnique({ where: { id: portfolioId }, select: { id: true } });
          if (exists) throw new ConflictException({ code: 'HASH_MISMATCH', portfolioId });
        } else {
          const current = await this.db.$transaction(async (tx) => {
            const portfolio = await tx.portfolio.findUnique({
              where: { id: portfolioId },
              select: { ownerId: true },
            });
            if (!portfolio || portfolio.ownerId !== userId) return null;
            return collectPortfolioStage(tx, portfolioId, userId);
          });
          if (!current || canonicalHash(current) !== item.expectedHash)
            throw new ConflictException({ code: 'HASH_MISMATCH', portfolioId });
        }
      } else if (item.kind === 'PROFILE') {
        if (decisions.profile === 'SKIP') continue;
        const current = await currentProfileHashFor(this.db, userId);
        if (!item.expectedHash || current !== item.expectedHash)
          throw new ConflictException({ code: 'HASH_MISMATCH', profile: true });
      }
    }
  }

  async confirmImport(
    userId: string,
    input: DataArchiveConfirmInput,
    idempotencyKey?: string,
  ): Promise<DataArchiveJob> {
    const job = await this.db.dataArchiveJob.findFirst({
      where: { id: input.jobId, userId, kind: 'IMPORT' },
      include: { items: true },
    });
    if (!job) throw new NotFoundException();
    const confirmKey = idempotencyKey
      ? canonicalHash({
          jobId: input.jobId,
          token: input.token,
          decisions: this.normalizeDecisions(input.decisions),
        })
      : null;
    const params = (job.params ?? {}) as Record<string, unknown>;
    if (job.status !== 'AWAITING_CONFIRM') {
      if (confirmKey && params.confirmKey === confirmKey) return jobView(job);
      throw new ConflictException({ code: 'PREVIEW_NOT_AWAITING_CONFIRM' });
    }
    if (job.previewTokenHash !== tokenHash(input.token))
      throw new ConflictException({ code: 'PREVIEW_INVALID_TOKEN' });
    if (
      (job.previewExpiresAt && job.previewExpiresAt.getTime() <= Date.now()) ||
      !(await archiveFileExists(job.archivePath)) ||
      (job.stagingPath !== null && !(await archiveFileExists(job.stagingPath)))
    ) {
      const expired = await this.expireArchiveJob(job, 'expired', ['AWAITING_CONFIRM']);
      throw new ConflictException({ code: expired ? 'PREVIEW_EXPIRED' : 'PREVIEW_NOT_AWAITING_CONFIRM' });
    }
    const decisions = this.normalizeDecisions(input.decisions);
    const preview = dataArchiveImportPreviewSchema.parse(job.preview);
    for (const portfolio of preview.portfolios) {
      if (
        (portfolio.state === 'BLOCKED' || portfolio.state === 'UNAVAILABLE') &&
        decisions.portfolios[portfolio.portfolioId] !== 'EXCLUDE'
      )
        throw new UnprocessableEntityException({
          code: portfolio.reason ?? 'BLOCKED_PORTFOLIO',
          portfolioId: portfolio.portfolioId,
        });
    }
    const knownPortfolios = new Set(preview.portfolios.map((portfolio) => portfolio.portfolioId));
    for (const id of Object.keys(decisions.portfolios)) {
      if (!knownPortfolios.has(id)) throw new BadRequestException({ code: 'UNKNOWN_PORTFOLIO' });
    }
    await this.preflight(userId, job, decisions);
    await this.db.$transaction(async (tx) => {
      const changed = await tx.dataArchiveJob.updateMany({
        where: { id: job.id, status: 'AWAITING_CONFIRM' },
        data: {
          status: 'APPLYING',
          decisions: decisions,
          params: { ...params, ...(confirmKey ? { confirmKey } : {}) },
          cancelRequested: false,
        },
      });
      if (!changed.count) throw new ConflictException({ code: 'PREVIEW_NOT_AWAITING_CONFIRM' });
      for (const item of job.items) {
        if (item.state !== 'PENDING') continue;
        const excluded =
          item.kind === 'PORTFOLIO'
            ? decisions.portfolios[item.portfolioId!] === 'EXCLUDE'
            : decisions.profile === 'SKIP';
        if (excluded) {
          await tx.dataArchiveItem.update({
            where: { id: item.id },
            data: { state: 'SKIPPED', result: { reason: 'excluded' } },
          });
        }
      }
    });
    void this.runImportJob(job.id);
    return this.getImportJob(userId, job.id);
  }

  async resumeImport(userId: string, jobId: string, idempotencyKey?: string): Promise<DataArchiveJob> {
    const job = await this.db.dataArchiveJob.findFirst({
      where: { id: jobId, userId, kind: 'IMPORT' },
      include: { items: true },
    });
    if (!job) throw new NotFoundException();
    const resumeKey = idempotencyKey ? canonicalHash({ action: 'resume', jobId, key: idempotencyKey }) : null;
    const params = (job.params ?? {}) as Record<string, unknown>;
    if (job.status === 'SUCCEEDED') return jobView(job);
    if (job.status === 'APPLYING' && resumeKey && params.resumeKey === resumeKey) return jobView(job);
    const resumable = job.status === 'INTERRUPTED' || job.status === 'PARTIAL' || job.status === 'FAILED';
    if (!resumable) throw new ConflictException({ code: 'RESUME_NOT_ALLOWED' });
    if (
      !job.archivePath ||
      !job.stagingPath ||
      !(await archiveFileExists(job.archivePath)) ||
      !(await archiveFileExists(job.stagingPath))
    )
      throw new ConflictException({ code: 'RESUME_EXPIRED' });
    if (!job.items.some((item) => item.state === 'PENDING' || item.state === 'RUNNING')) return jobView(job);
    const decisions = dataArchiveDecisionsParsedSchema.parse(job.decisions);
    // Reconcile items interrupted mid-transaction before any new preflight.
    for (const item of job.items) {
      if (item.state !== 'RUNNING') continue;
      if (item.idempotencyKey && item.bodyHash) {
        const command: SyncCommandContext = {
          userId,
          key: item.idempotencyKey,
          endpoint: 'data.archive.import',
          bodyHash: item.bodyHash,
          baseRevisions: null,
        };
        const cached = await cachedSyncCommand(this.db, command).catch(() => ({ found: false as const }));
        if (cached.found) {
          await this.db.dataArchiveItem.update({
            where: { id: item.id },
            data: { state: 'APPLIED', result: cached.value as Prisma.InputJsonValue, errorCode: null },
          });
          continue;
        }
      }
      await this.db.dataArchiveItem.update({
        where: { id: item.id },
        data: { state: 'PENDING', errorCode: null },
      });
    }
    const refreshed = await this.db.dataArchiveJob.findUniqueOrThrow({
      where: { id: jobId },
      include: { items: true },
    });
    if (!refreshed.items.some((item) => item.state === 'PENDING')) {
      if (job.status === 'INTERRUPTED') await this.finishImportJob(jobId);
      return this.getImportJob(userId, jobId);
    }
    await this.preflight(userId, refreshed, decisions);
    const changed = await this.db.dataArchiveJob.updateMany({
      where: { id: jobId, status: refreshed.status },
      data: {
        status: 'APPLYING',
        cancelRequested: false,
        leaseOwner: null,
        leaseUntil: null,
        ...(resumeKey ? { params: { ...params, resumeKey } } : {}),
      },
    });
    if (!changed.count) throw new ConflictException({ code: 'JOB_CHANGED' });
    void this.runImportJob(jobId);
    return this.getImportJob(userId, jobId);
  }

  async cancelImport(userId: string, jobId: string): Promise<void> {
    const job = await this.db.dataArchiveJob.findFirst({
      where: { id: jobId, userId, kind: 'IMPORT' },
      include: { items: true },
    });
    if (!job) throw new NotFoundException();
    if (['SUCCEEDED', 'PARTIAL', 'CONFLICT', 'FAILED', 'CANCELLED', 'EXPIRED'].includes(job.status)) return;
    if (job.status === 'APPLYING' && this.running.has(jobId)) {
      await this.db.dataArchiveJob.update({ where: { id: jobId }, data: { cancelRequested: true } });
      return;
    }
    await this.db.$transaction(async (tx) => {
      await tx.dataArchiveItem.updateMany({
        where: { jobId, state: 'PENDING' },
        data: { state: 'SKIPPED', result: { reason: 'cancelled' } },
      });
      await tx.dataArchiveJob.update({
        where: { id: jobId },
        data: {
          status: 'CANCELLED',
          cancelRequested: true,
          errorCode: 'CANCELLED',
          archivePath: null,
          stagingPath: null,
          leaseOwner: null,
          leaseUntil: null,
          expiresAt: new Date(Date.now() + archiveConfig().retentionMs),
        },
      });
    });
    await removeArchivePath(job.archivePath);
    await removeArchivePath(job.stagingPath);
    await removeArchiveDir(`imports/${jobId}`);
  }

  private async readStaging(relative: string | null): Promise<NormalizedArchive> {
    if (!relative) throw new ArchiveValidationError('STAGING_MISSING');
    let parsed: StoredStaging;
    try {
      parsed = JSON.parse((await readArchiveFile(relative)).toString('utf8')) as StoredStaging;
    } catch {
      throw new ArchiveValidationError('STAGING_INVALID');
    }
    return {
      manifest: parsed.archive.manifest,
      profile: parsed.archive.profile,
      portfolios: new Map(Object.entries(parsed.archive.portfolios)),
      skipped: parsed.archive.skipped,
      omitted: parsed.archive.omitted,
    };
  }

  private async runImportJob(jobId: string) {
    if (this.running.has(jobId) || this.stopped) return;
    this.running.add(jobId);
    try {
      const job = await this.db.dataArchiveJob.findFirst({
        where: { id: jobId, kind: 'IMPORT' },
        include: { items: true },
      });
      if (!job || job.status !== 'APPLYING') return;
      const lease = await this.db.dataArchiveJob.updateMany({
        where: {
          id: jobId,
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
        },
        data: { leaseOwner: instanceId, leaseUntil: new Date(Date.now() + 60000) },
      });
      if (!lease.count) return;
      const decisions = dataArchiveDecisionsParsedSchema.parse(job.decisions);
      let archive: NormalizedArchive;
      try {
        archive = await this.readStaging(job.stagingPath);
      } catch (error) {
        await this.db.dataArchiveItem.updateMany({
          where: { jobId, state: 'PENDING' },
          data: { state: 'FAILED', errorCode: safeErrorCode(error) },
        });
        await this.finishImportJob(jobId);
        return;
      }
      for (;;) {
        const [current] = await this.db.dataArchiveJob.updateManyAndReturn({
          where: { id: jobId, leaseOwner: instanceId, status: 'APPLYING' },
          data: { leaseUntil: new Date(Date.now() + 60000) },
        });
        if (!current) break;
        if (current.cancelRequested) {
          await this.db.dataArchiveItem.updateMany({
            where: { jobId, state: 'PENDING' },
            data: { state: 'SKIPPED', result: { reason: 'cancelled' } },
          });
          await this.finishImportJob(jobId);
          break;
        }
        const items = await this.db.dataArchiveItem.findMany({
          where: { jobId },
          orderBy: [{ createdAt: 'asc' }, { targetKey: 'asc' }],
        });
        // Profile is always applied after all portfolios.
        const next =
          items.find((item) => item.state === 'PENDING' && item.kind === 'PORTFOLIO') ??
          items.find((item) => item.state === 'PENDING' && item.kind === 'PROFILE');
        if (!next) {
          await this.finishImportJob(jobId);
          break;
        }
        const attemptNo = next.attemptNo + 1;
        const idempotencyKey =
          next.kind === 'PROFILE' ? `${jobId}:profile:${attemptNo}` : `${jobId}:${next.portfolioId}:${attemptNo}`;
        const targetDecisions = {
          archiveSha256: job.archiveSha256,
          targetKey: next.targetKey,
          policy: next.kind === 'PORTFOLIO' ? archivePolicyFor(decisions, next.portfolioId!) : decisions.profile,
          records: decisions.records.filter((record) => record.portfolioId === next.portfolioId),
          expectedHash: next.expectedHash,
          adapter: 1,
        };
        const bodyHash = canonicalHash(targetDecisions);
        const claimed = await this.db.dataArchiveItem.updateMany({
          where: { id: next.id, state: 'PENDING' },
          data: {
            state: 'RUNNING',
            attemptNo,
            idempotencyKey,
            bodyHash,
            leaseUntil: new Date(Date.now() + 60000),
            errorCode: null,
          },
        });
        if (!claimed.count) continue;
        const command: SyncCommandContext = {
          userId: job.userId,
          key: idempotencyKey,
          endpoint: 'data.archive.import',
          bodyHash,
          baseRevisions: null,
        };
        try {
          if (next.kind === 'PORTFOLIO') {
            const portfolioId = next.portfolioId!;
            const policy = archivePolicyFor(decisions, portfolioId);
            if (policy === 'EXCLUDE') {
              await this.db.dataArchiveItem.update({
                where: { id: next.id },
                data: { state: 'SKIPPED', result: { reason: 'excluded' } },
              });
              continue;
            }
            const stage = archive.portfolios.get(portfolioId);
            if (!stage) throw new ImportApplyError('STAGING_PORTFOLIO_MISSING');
            const result = await writePortfolio({
              db: this.db,
              actorId: job.userId,
              command,
              timeoutMs: archiveConfig().importLimitMs,
              mutate: async (tx, write) => {
                const summary = await applyPortfolioTx(tx, {
                  userId: job.userId,
                  jobId,
                  archive: stage,
                  decisions,
                  expectedHash: next.expectedHash,
                  declaredPolicy: policy,
                });
                if (summary.created === 0 && summary.replaced === 0) {
                  write.declareNoAudit();
                } else {
                  write.declareAudit({
                    category: 'data',
                    action: 'data.import',
                    entityId: portfolioId,
                    metadata: {
                      jobId,
                      policy,
                      created: summary.created,
                      replaced: summary.replaced,
                      skipped: summary.skipped,
                      unchanged: summary.unchanged,
                    },
                  });
                }
                return summary;
              },
            });
            await this.db.dataArchiveItem.update({
              where: { id: next.id },
              data: { state: 'APPLIED', result: result, errorCode: null },
            });
          } else {
            if (decisions.profile === 'SKIP') {
              await this.db.dataArchiveItem.update({
                where: { id: next.id },
                data: { state: 'SKIPPED', result: { reason: 'excluded' } },
              });
              continue;
            }
            const result = await this.db.$transaction(
              async (tx) => {
                const existing = await beginSyncCommand(tx, command);
                if (existing.cached) return existing.value as Record<string, unknown>;
                const currentHash = await currentProfileHashFor(tx, job.userId);
                if (!next.expectedHash || currentHash !== next.expectedHash)
                  throw new ImportApplyError('HASH_MISMATCH');
                const archiveHash = profileContentHash(archive.profile);
                if (archiveHash === currentHash) {
                  const result = { profile: true, created: 0, unchanged: 1, replaced: 0, skipped: 0 };
                  await completeSyncCommand(tx, command, result);
                  return result;
                }
                const portfolioItems = (
                  await tx.dataArchiveItem.findMany({
                    where: { jobId, kind: 'PORTFOLIO', state: { in: ['APPLIED', 'SKIPPED'] } },
                    select: { portfolioId: true },
                  })
                )
                  .map((item) => item.portfolioId)
                  .filter((id): id is string => id !== null);
                const existingPortfolios = await tx.portfolio.findMany({
                  where: accessible(job.userId),
                  select: { id: true },
                });
                const allowed = new Set([...existingPortfolios.map((item) => item.id), ...portfolioItems]);
                await applyProfileTx(tx, job.userId, archive.profile, allowed);
                const result = { profile: true, created: 1, unchanged: 0, replaced: 0, skipped: 0 };
                await audit(tx, {
                  actorId: job.userId,
                  category: 'data',
                  action: 'data.import',
                  metadata: { jobId, profile: true },
                });
                await completeSyncCommand(tx, command, result);
                return result;
              },
              { timeout: archiveConfig().importLimitMs },
            );
            await this.db.dataArchiveItem.update({
              where: { id: next.id },
              data: { state: 'APPLIED', result: result as Prisma.InputJsonValue, errorCode: null },
            });
          }
        } catch (error) {
          const code =
            error instanceof ImportApplyError
              ? error.code
              : error instanceof ArchiveValidationError
                ? error.code
                : safeErrorCode(error);
          const conflict = ['HASH_MISMATCH', 'UNIQUE_COLLISION', 'NOT_OWNER'].includes(code);
          await this.db.dataArchiveItem.update({
            where: { id: next.id },
            data: { state: conflict ? 'CONFLICT' : 'FAILED', errorCode: code },
          });
          await this.finishImportJob(jobId);
          break;
        }
      }
    } catch (error) {
      this.logger.error('Не удалось выполнить импорт архива данных.', safeErrorCode(error));
      await this.db
        .$transaction(async (tx) => {
          const [failed] = await tx.dataArchiveJob.updateManyAndReturn({
            where: { id: jobId, leaseOwner: instanceId, status: 'APPLYING' },
            select: { userId: true },
            data: { status: 'FAILED', errorCode: safeErrorCode(error), leaseOwner: null, leaseUntil: null },
          });
          if (failed) await notifySystem(tx, failed.userId, { type: 'archiveImportFailed', id: jobId });
        })
        .catch(() => undefined);
    } finally {
      this.running.delete(jobId);
    }
  }

  private async finishImportJob(jobId: string) {
    const job = await this.db.dataArchiveJob.findUniqueOrThrow({ where: { id: jobId } });
    const items = await this.db.dataArchiveItem.findMany({ where: { jobId } });
    const hasConflict = items.some((item) => item.state === 'CONFLICT');
    const hasFailed = items.some((item) => item.state === 'FAILED');
    const hasPending = items.some((item) => item.state === 'PENDING' || item.state === 'RUNNING');
    const applied = items.filter((item) => item.state === 'APPLIED').length;
    let status: ApplyingStatus;
    if (job.cancelRequested) status = 'CANCELLED';
    else if (hasConflict) status = 'CONFLICT';
    else if (hasFailed || hasPending) status = applied > 0 ? 'PARTIAL' : 'FAILED';
    else status = 'SUCCEEDED';
    const config = archiveConfig();
    const terminal = ['SUCCEEDED', 'PARTIAL', 'CONFLICT', 'FAILED', 'CANCELLED'].includes(status);
    const resumablePending =
      (status === 'PARTIAL' || status === 'FAILED') && items.some((item) => item.state === 'PENDING');
    const keepFiles = !terminal || resumablePending;
    if (!keepFiles) {
      await removeArchivePath(job.archivePath);
      await removeArchivePath(job.stagingPath);
    }
    const errorItem = items.find((item) => item.state === 'CONFLICT' || item.state === 'FAILED');
    const uploadDeadline = job.createdAt.getTime() + 24 * 60 * 60 * 1000;
    const expiresAt = new Date(
      resumablePending
        ? Math.min(uploadDeadline, Date.now() + config.retentionMs)
        : Date.now() + config.retentionMs,
    );
    await this.db.$transaction(async (tx) => {
      await tx.dataArchiveJob.update({
        where: { id: jobId, status: job.status },
        data: {
          status,
          errorCode: errorItem?.errorCode ?? (status === 'CANCELLED' ? 'CANCELLED' : null),
          leaseOwner: null,
          leaseUntil: null,
          ...(keepFiles ? {} : { archivePath: null, stagingPath: null }),
          expiresAt,
          result: {
            applied,
            skipped: items.filter((item) => item.state === 'SKIPPED').length,
            failed: items.filter((item) => item.state === 'FAILED').length,
            conflict: items.filter((item) => item.state === 'CONFLICT').length,
            pending: items.filter((item) => item.state === 'PENDING').length,
          },
        },
      });
      if (status !== 'CANCELLED')
        await notifySystem(tx, job.userId, {
          id: jobId,
          type: status === 'SUCCEEDED' ? 'archiveImported' : 'archiveImportFailed',
        });
    });
  }
}

type ApplyingStatus =
  'APPLYING' | 'SUCCEEDED' | 'PARTIAL' | 'CONFLICT' | 'FAILED' | 'CANCELLED' | 'EXPIRED' | 'INTERRUPTED';
