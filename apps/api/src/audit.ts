import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request } from 'express';
import type { Database } from './database.js';
import type { AuditResult, Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;
type Sink = Database | Tx;
type Metadata = Record<string, unknown>;

export type AuditClient = { ip?: string; userAgent?: string };
export type AuditInput = {
  actorId?: string | null;
  category: string;
  action: string;
  targetUserId?: string | null;
  portfolioIds?: string[];
  entityId?: string | null;
  result?: AuditResult;
  metadata?: Metadata;
  client?: AuditClient;
  deviceId?: string | null;
};

// Контекст запроса хранит устройство текущей сессии, чтобы каждое действие
// из веб-сессии/PWA автоматически попадало в журнал с привязкой к устройству.
type AuditContext = { deviceId: string | null; demo: boolean };
const auditContext = new AsyncLocalStorage<AuditContext>();

export function withAuditContext<T>(fn: () => T): T {
  return auditContext.run({ deviceId: null, demo: false }, fn);
}

export function setAuditDevice(deviceId: string | null | undefined) {
  const store = auditContext.getStore();
  if (store) store.deviceId = deviceId ?? null;
}

export function setDemoContext(demo: boolean) {
  const store = auditContext.getStore();
  if (store) store.demo = demo;
}

export function isDemoContext() {
  return auditContext.getStore()?.demo ?? false;
}

export function currentAuditDevice() {
  return auditContext.getStore()?.deviceId ?? null;
}

const sensitiveKey = /password|token|secret|hash|amount|comment|^name$/i;

export function clientOf(req: Request): AuditClient {
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() || req.ip || '';
  const rawAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  return {
    ...(rawIp ? { ip: rawIp.slice(0, 64) } : {}),
    ...(rawAgent ? { userAgent: rawAgent.slice(0, 200) } : {}),
  };
}

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4) return undefined;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value.slice(0, 200);
  if (Array.isArray(value)) {
    return value
      .slice(0, 50)
      .map((item) => scrub(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (sensitiveKey.test(key)) continue;
      const clean = scrub(item, depth + 1);
      if (clean !== undefined) result[key] = clean;
    }
    return result;
  }
  return undefined;
}

export const auditDeviceSelect = {
  id: true,
  platform: true,
  browser: true,
  name: true,
  forgottenAt: true,
  lastSeenAt: true,
} as const;

type AuditDeviceRecord = {
  id: string;
  platform: string;
  browser: string;
  name: string | null;
  forgottenAt: Date | null;
  lastSeenAt?: Date;
};

export function auditDeviceView(device: AuditDeviceRecord) {
  const forgotten = !!device.forgottenAt;
  return {
    id: device.id,
    platform: device.platform,
    browser: device.browser,
    name: forgotten ? null : device.name,
    forgotten,
  };
}

export function scrubAuditMetadata(metadata: unknown): Record<string, unknown> {
  const clean = scrub(metadata ?? {});
  return clean && typeof clean === 'object' && !Array.isArray(clean) ? (clean as Record<string, unknown>) : {};
}

export async function audit(sink: Sink, input: AuditInput) {
  if (isDemoContext()) return 0n;
  const { id } = await sink.auditEvent.create({
    select: { id: true },
    data: {
      actorId: input.actorId ?? null,
      category: input.category,
      action: input.action,
      targetUserId: input.targetUserId ?? null,
      portfolioIds: input.portfolioIds ?? [],
      entityId: input.entityId ?? null,
      result: input.result ?? 'SUCCESS',
      metadata: scrubAuditMetadata(input.metadata) as Prisma.InputJsonValue,
      ip: input.client?.ip ?? null,
      userAgent: input.client?.userAgent ?? null,
      deviceId: input.deviceId !== undefined ? input.deviceId : currentAuditDevice(),
    },
  });
  return id;
}

function forgottenMetadata(metadata: Prisma.JsonValue) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return metadata;
  const result = { ...(metadata as Record<string, unknown>) };
  for (const key of Object.keys(result)) {
    if (/^device.?name$/i.test(key)) delete result[key];
  }
  return result;
}

export function auditView(
  event: {
    id: bigint;
    createdAt: Date;
    actorId: string | null;
    category: string;
    action: string;
    targetUserId: string | null;
    portfolioIds: string[];
    entityId: string | null;
    result: AuditResult;
    metadata: Prisma.JsonValue;
    ip: string | null;
    userAgent: string | null;
    deviceId: string | null;
    device?: AuditDeviceRecord | null;
  },
  actorLabel: string,
) {
  const forgotten = !!event.device?.forgottenAt;
  return {
    id: String(event.id),
    createdAt: event.createdAt,
    actorId: event.actorId,
    actorLabel,
    category: event.category,
    action: event.action,
    targetUserId: event.targetUserId,
    portfolioIds: event.portfolioIds,
    entityId: event.entityId,
    result: event.result,
    metadata: forgotten ? forgottenMetadata(event.metadata) : event.metadata,
    ip: forgotten ? null : event.ip,
    userAgent: forgotten ? null : event.userAgent,
    deviceId: event.deviceId,
    device: event.device ? auditDeviceView(event.device) : null,
  };
}
