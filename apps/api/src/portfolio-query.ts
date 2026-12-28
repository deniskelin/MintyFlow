import { BadRequestException } from '@nestjs/common';

const referencePattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export interface RequestedPortfolios {
  /** A single legacy `portfolio=...` query value. */
  readonly single: string | null;
  /** Explicit selection values from repeated `portfolio=...` parameters. */
  readonly ids: readonly string[];
}

export function requestedPortfolios(value: unknown): RequestedPortfolios {
  if (value === undefined || value === null) return { single: null, ids: [] };
  if (typeof value === 'string') {
    if (value === '') return { single: null, ids: [] };
    if (!referencePattern.test(value)) throw new BadRequestException();
    return { single: value.toLowerCase(), ids: [value.toLowerCase()] };
  }
  if (!Array.isArray(value)) throw new BadRequestException();
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (item === undefined || item === null || item === '') continue;
    if (typeof item !== 'string' || !referencePattern.test(item)) throw new BadRequestException();
    const id = item.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return { single: null, ids };
}
