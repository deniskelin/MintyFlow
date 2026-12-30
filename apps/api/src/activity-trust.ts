import { createHash } from 'node:crypto';
import { clearedDeviceTrust } from './access.js';
import type { Database } from './database.js';
import { recordInformation } from './participant-records.js';

// Забираем истёкшее доверие условной записью. Продление, отзыв и другой
// экземпляр обслуживания исключают повтор, даже после очистки центра.
export async function expireTrust(db: Database, now: Date) {
  const where = { trustedUntil: { lte: now }, forgottenAt: null, user: { status: 'ACTIVE' as const } };
  const devices = await db.device.findMany({
    where,
    select: { id: true, userId: true, trustedUntil: true },
    orderBy: { trustedUntil: 'asc' },
    take: 100,
  });
  for (const { id, userId, trustedUntil } of devices) {
    if (!trustedUntil) continue;
    await db.$transaction(async (tx) => {
      const result = await tx.device.updateMany({
        where: { ...where, id, userId, trustedUntil },
        data: clearedDeviceTrust(),
      });
      if (!result.count) return;
      const context = { userId, type: 'trustExpired', portfolioId: null, importance: 'important' } as const;

      await recordInformation(
        tx,
        createHash('sha256')
          .update(id + trustedUntil.toISOString())
          .digest('hex'),
        [context],
      );
    });
  }
}
