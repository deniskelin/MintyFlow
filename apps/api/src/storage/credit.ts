import { z } from 'zod';
import { creditPolicyBodySchema, idSchema, statementSchema, type CreditSaveInput } from '@mintyflow/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import { buildPolicy, type Policy } from '../credit/policy.js';
import { parseStored, serializeJson, StorageFormatError, unwrapStored } from './common.js';

const storedStatementSchema = statementSchema.extend({ userId: idSchema.optional() });
const storedStatementsSchema = z.array(storedStatementSchema);
export type StoredStatement = z.infer<typeof storedStatementSchema>;

function authorIdOf(raw: unknown): string | null {
  return raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    'authorId' in raw &&
    typeof raw.authorId === 'string'
    ? raw.authorId
    : null;
}

export const CreditPolicyStore = {
  decode(raw: Prisma.JsonValue | null | undefined, authorId?: string | null): Policy {
    if (raw == null) throw new StorageFormatError('Account.credit');
    const value = unwrapStored(raw);
    const parsed = creditPolicyBodySchema.safeParse(value);
    if (!parsed.success) throw new StorageFormatError('Account.credit');
    return buildPolicy(parsed.data, authorId === undefined ? authorIdOf(value) : authorId);
  },

  decodeNullable(raw: Prisma.JsonValue | null | undefined, authorId?: string | null): Policy | null {
    return raw == null ? null : CreditPolicyStore.decode(raw, authorId);
  },

  fromInput(input: CreditSaveInput, authorId: string | null): Policy {
    return buildPolicy(input, authorId);
  },

  encode(policy: Policy): Prisma.InputJsonValue {
    return serializeJson(policy);
  },
};

export const StatementStore = {
  decode(raw: Prisma.JsonValue | null | undefined): StoredStatement[] {
    if (raw == null) return [];
    return parseStored(raw, storedStatementsSchema, 'Account.statements');
  },

  encode(statements: readonly StoredStatement[]): Prisma.InputJsonValue {
    return serializeJson(statements);
  },

  latest(statements: readonly StoredStatement[]): StoredStatement | undefined {
    return statements.at(-1);
  },
};
