import type { Prisma } from './generated/prisma/client.js';
type Tx = Prisma.TransactionClient;

// Записи, которые нужно выполнить только на пути мутации; чтение их лишь планирует и отбрасывает.
export function deferredWrites() {
  const pending: ((tx: Tx) => Promise<void>)[] = [];
  return {
    get size() {
      return pending.length;
    },
    add(write: (tx: Tx) => Promise<void>) {
      pending.push(write);
    },
    async apply(tx: Tx) {
      for (const write of pending) await write(tx);
    },
  };
}
export type DeferredWrites = ReturnType<typeof deferredWrites>;
