import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from './generated/prisma/client.js';

export type SyncCommandContext = {
  userId: string;
  key: string;
  endpoint: string;
  bodyHash: string;
  baseRevisions: Record<string, number> | null;
};

function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + stable(record[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value) ?? 'null';
}

export function commandContext(
  userId: string,
  key: string | undefined,
  endpoint: string,
  body: unknown,
): SyncCommandContext | undefined {
  if (key === undefined || key === '') return undefined;
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException();
  let baseRevisions: Record<string, number> | null = null;
  if (body && typeof body === 'object' && 'baseRevisions' in body) {
    const raw = (body as { baseRevisions?: unknown }).baseRevisions;
    if (raw !== undefined && raw !== null) {
      if (typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException();
      baseRevisions = {};
      for (const [id, revision] of Object.entries(raw as Record<string, unknown>)) {
        if (
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
          typeof revision !== 'number' ||
          !Number.isInteger(revision) ||
          revision < 0
        )
          throw new BadRequestException();
        baseRevisions[id] = revision;
      }
    }
  }
  return {
    userId,
    key,
    endpoint,
    bodyHash: createHash('sha256')
      .update(stable(body ?? null))
      .digest('hex'),
    baseRevisions,
  };
}

export async function checkBaseRevisions(tx: Prisma.TransactionClient, revisions: Record<string, number> | null) {
  if (!revisions) return;
  const ids = Object.keys(revisions);
  if (!ids.length) return;
  const rows = await tx.operation.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      revision: true,
      portfolioId: true,
      kind: true,
      name: true,
      comment: true,
      amount: true,
      planned: true,
      due: true,
      closed: true,
      cancelled: true,
      accountId: true,
      categoryId: true,
      group: true,
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const conflict = ids.some((id) => !byId.has(id) || byId.get(id)!.revision !== revisions[id]);
  if (!conflict) return;
  throw new ConflictException({
    code: 'conflict',
    current: rows.map((row) => ({ ...row, amount: String(row.amount) })),
  });
}
