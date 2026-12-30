import { activityCategories, mandatorySecurityTypes } from '@mintyflow/contracts';
import { systemTargets } from './system-notifications.js';

const hints = {
  update: 'Проверьте наличие обновления в разделе «О программе».',
  offline: 'Проверьте подключение и состояние локальной копии.',
  queue: 'Проверьте очередь изменений на устройстве, где вы их внесли.',
  exchange: 'Откройте журнал операций для проверки данных.',
  dataArchive: 'Проверьте результат в разделе «Архив данных».',
  notificationSettings: 'Проверьте подключение каналов уведомлений.',
};
export function activityContent(
  type: keyof typeof activityCategories,
  portfolioId: string | null,
  portfolios: { id: string; name: string; archived: boolean }[],
) {
  const category = activityCategories[type];
  if (category === 'security' || category === 'system') {
    if (portfolioId !== null) return;
    const target = Object.hasOwn(systemTargets, type)
      ? systemTargets[type as keyof typeof systemTargets]
      : undefined;
    return {
      portfolioId: null,
      open: true,
      message: target ? hints[target] : 'Если вы этого не делали, проверьте устройства и защиту аккаунта.',
      subscriptionReason: mandatorySecurityTypes.has(type)
        ? 'Обязательное уведомление безопасности'
        : target
          ? 'События приложения'
          : 'Безопасность вашего аккаунта',
    };
  }
  const p = portfolios.find((p) => p.id === portfolioId);
  if (!p || (p.archived && type !== 'portfolioArchived')) return;
  return {
    portfolioId: p.id,
    open: !p.archived,
    message: p.name,
    subscriptionReason: 'Вы участвуете в этом портфеле',
  };
}
