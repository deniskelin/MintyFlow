import type { Prisma } from '../generated/prisma/client.js';
import type { z } from 'zod';

// Версия формата JSON-колонок. Записи v1 хранятся в историческом виде, чтобы
// существующие SQL-запросы (например, обезличивание в danger.ts) продолжали работать.
// Разбор понимает и обёртку `{ $version, data }` для будущих версий.
export const STORAGE_VERSION = 1;

export class StorageFormatError extends Error {
  constructor(readonly column: string) {
    super(`Некорректный формат хранения: ${column}`);
    this.name = 'StorageFormatError';
  }
}

type StoredEnvelope = { $version: number; data: unknown };

function isRecord(value: unknown): value is { [key: string]: unknown } {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function unwrapStored(raw: unknown): unknown {
  if (isRecord(raw) && '$version' in raw && 'data' in raw && typeof raw.$version === 'number') {
    const envelope = raw as StoredEnvelope;
    if (envelope.$version > STORAGE_VERSION) throw new StorageFormatError('version');
    return envelope.data;
  }
  return raw;
}

export function parseStored<T>(raw: unknown, schema: z.ZodType<T>, column: string): T {
  const parsed = schema.safeParse(unwrapStored(raw));
  if (!parsed.success) throw new StorageFormatError(column);
  return parsed.data;
}

export function serializeJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
