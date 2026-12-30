import type { Prisma } from './generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

// Блокирует всех активных администраторов в детерминированном порядке до конца транзакции.
// Используется всеми действиями, которые могут нарушить инвариант «хотя бы один администратор».
export async function lockActiveAdmins(tx: Tx) {
  return tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User" WHERE "isAdmin" = true AND "status" = 'ACTIVE' ORDER BY id FOR UPDATE
  `;
}
