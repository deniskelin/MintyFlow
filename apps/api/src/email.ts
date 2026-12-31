import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { NotificationSettings, NotificationType } from '@mintyflow/contracts';
import { validAddress, type EmailTransport } from './email-transport.js';
import { localDate } from './timezone.js';

type Binding = { address: string; id: string };
export interface EmailState {
  verified: Binding | null;
  pending: (Binding & { hash: string; expires: Date; attempts: number }) | null;
  requestedAt: Date | null;
  testedAt: Date | null;
}

export interface EmailJob {
  userId: string;
  bindingId: string;
  deliveryId: string;
  portfolioId: string | null;
  type: NotificationType;
}

export interface EmailDecision {
  authorized: boolean;
  current: boolean;
  mode: 'off' | 'immediate';
  values: NotificationSettings['preferences'][number]['values'];
}

export interface EmailTransaction {
  active: boolean;
  address: string | null;
  timezone: string;
  state: EmailState;
  save(state: EmailState): Promise<void>;
  // Сверить получателя, права, источник, версию и эффективное правило почты в текущей транзакции.
  resolve(job: EmailJob, now: Date): Promise<EmailDecision>;
  // Уникальны deliveryId и (userId, portfolioId или общий ключ, type, localDay) независимо от привязки.
  reserve(job: EmailJob, localDay: string): Promise<boolean>;
}

export interface EmailStore {
  // Заблокировать строку пользователя до чтения состояния и завершить транзакцию до вызова SMTP.
  locked<T>(userId: string, run: (tx: EmailTransaction) => Promise<T>): Promise<T>;
  // Только после явного временного отказа SMTP. При сбое фиксации оставить резерв до сверки.
  release(deliveryId: string): Promise<void>;
}

const labels: Partial<Record<NotificationType, string>> = {
  upcoming: 'Скоро платёж',
  dueToday: 'Платёж сегодня',
  overdue: 'Просрочен платёж',
  assigned: 'Назначен ответственный',
  cashGap: 'Возможен кассовый разрыв',
  credit: 'Событие по кредиту',
  invitation: 'Приглашение',
  roleChanged: 'Роль изменена',
  news: 'Новости приложения',
  digest: 'Сводка по расписанию',
  accessRevoked: 'Доступ отозван',
  ownership: 'Владелец изменён',
  portfolioDeleted: 'Портфель удалён',
};

// Даже подробный режим ограничен названием типа из закрытого словаря.
export function emailPreview(type: NotificationType, privacy: EmailDecision['values']['privacy']) {
  const label = labels[type];
  return label && (privacy === 'standard' || privacy === 'detailed')
    ? 'MintyFlow · ' + label
    : 'В MintyFlow есть важное уведомление';
}

function digest(id: string, code: string) {
  return createHash('sha256')
    .update(id + ':' + code)
    .digest('hex');
}

function recent(last: Date | null, now: Date) {
  return last !== null && now.getTime() - last.getTime() < 60_000;
}

function connected(tx: EmailTransaction) {
  return tx.active && validAddress(tx.address) && tx.state.verified?.address === tx.address
    ? tx.state.verified
    : null;
}

export function emailChannel(store: EmailStore, send: EmailTransport | null, clock = () => new Date()) {
  return {
    status(userId: string) {
      return store.locked(userId, (tx) =>
        Promise.resolve({
          available: !!send && tx.active && validAddress(tx.address),
          verified: !!connected(tx),
        }),
      );
    },

    disable(userId: string) {
      return store.locked(userId, (tx) => tx.save({ ...tx.state, verified: null, pending: null }));
    },

    async request(userId: string) {
      if (!send) return 'unavailable' as const;
      const result = await store.locked(userId, async (tx) => {
        const now = clock();
        if (!tx.active || !validAddress(tx.address)) return 'unavailable' as const;
        if (recent(tx.state.requestedAt, now)) return 'rateLimited' as const;
        const id = randomUUID();
        const code = String(randomInt(10000000, 100000000));
        const pending = {
          id,
          address: tx.address,
          hash: digest(id, code),
          expires: new Date(now.getTime() + 600_000),
          attempts: 0,
        };
        await tx.save({ ...tx.state, pending, requestedAt: now });
        return { address: tx.address, code };
      });
      if (typeof result === 'string') return result;
      return send(
        result.address,
        'Код подтверждения почты MintyFlow — ' +
          result.code +
          '. Действует 10 минут. Если вы не запрашивали код, проигнорируйте письмо.',
      ).catch(() => 'unknown' as const);
    },

    confirm(userId: string, code: string) {
      return store.locked(userId, async (tx) => {
        const { pending } = tx.state;
        if (!pending || !tx.active || pending.address !== tx.address || pending.expires <= clock()) return false;
        if (!/^\d{8}$/.test(code) || digest(pending.id, code) !== pending.hash) {
          const attempts = pending.attempts + 1;
          await tx.save({ ...tx.state, pending: attempts >= 5 ? null : { ...pending, attempts } });
          return false;
        }
        await tx.save({ ...tx.state, pending: null, verified: { id: pending.id, address: pending.address } });
        return true;
      });
    },

    async test(userId: string) {
      if (!send) return 'unavailable' as const;
      const result = await store.locked(userId, async (tx) => {
        const now = clock();
        const binding = connected(tx);
        if (!binding) return 'unverified' as const;
        if (recent(tx.state.testedAt, now)) return 'rateLimited' as const;
        await tx.save({ ...tx.state, testedAt: now });
        return binding;
      });
      if (typeof result === 'string') return result;
      return send(result.address, 'Проверка почтовых уведомлений MintyFlow.').catch(() => 'unknown' as const);
    },

    async deliver(job: EmailJob) {
      if (!send) return 'unavailable' as const;
      const result = await store.locked(job.userId, async (tx) => {
        const now = clock();
        const binding = connected(tx);
        if (!binding || binding.id !== job.bindingId) return 'cancelled' as const;
        const rule = await tx.resolve(job, now);
        if (!rule.authorized || !rule.current || rule.mode !== 'immediate') return 'cancelled' as const;
        if (!(await tx.reserve(job, localDate(now, tx.timezone)))) return 'duplicate' as const;
        return { address: binding.address, text: emailPreview(job.type, rule.values.privacy) };
      });
      if (typeof result === 'string') return result;
      const outcome = await send(result.address, result.text).catch(() => 'unknown' as const);
      if (outcome === 'temporary') await store.release(job.deliveryId);
      return outcome;
    },
  };
}
