import { auditDeviceLabel } from '../audit-journal';
import type { AuditDevice, AuditEvent } from '../contracts';
import { ru } from '../ru';
import type { JournalActorType, JournalEventView, JournalLabelContext, JournalPortfolioInput } from './types';

const actionEntries = Object.entries(ru.auditUi.actions);
const categoryEntries = Object.entries(ru.auditUi.categories);
const resultEntries = Object.entries(ru.auditUi.results);

export const journalDeviceLabels = {
  forgotten: ru.auditUi.deviceForgotten,
  none: ru.adminPanel.noDevice,
  other: ru.auditUi.deviceOther,
};

export function shortId(value: string) {
  return value.slice(0, 8);
}

export function labelFrom(entries: [string, string][], value: string) {
  const entry = entries.find(([key]) => key === value);
  return entry ? entry[1] : value;
}

export function actionLabel(value: string) {
  return labelFrom(actionEntries, value);
}

export function categoryLabel(value: string) {
  return labelFrom(categoryEntries, value);
}

export function resultLabel(value: string) {
  return labelFrom(resultEntries, value);
}

export function journalDateTime(value: string | null | undefined) {
  if (!value) return '—';
  return new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
}

export function portfolioName(portfolios: readonly JournalPortfolioInput[], id: string) {
  return portfolios.find((portfolio) => portfolio.id === id)?.name ?? shortId(id);
}

export function deviceFilterLabel(devices: readonly AuditDevice[], value: string) {
  if (value === 'none') return ru.adminPanel.noDevice;
  if (value === 'forgotten') return ru.adminPanel.allForgottenDevices;
  const device = devices.find((item) => item.id === value);
  return device ? auditDeviceLabel(device, journalDeviceLabels) : shortId(value);
}

function actor(event: AuditEvent, userId: string): { type: JournalActorType; label: string } {
  if (!event.actorId) return { type: 'system', label: ru.adminPanel.actorSystem };
  if (event.actorId === userId) return { type: 'self', label: ru.adminPanel.actorSelf };
  return { type: 'admin', label: ru.adminPanel.actorAdmin };
}

function targetType(action: string) {
  const separator = action.indexOf('.');
  return separator > 0 ? action.slice(0, separator) : 'entity';
}

export function toJournalEventView(event: AuditEvent, context: JournalLabelContext): JournalEventView {
  return {
    id: event.id,
    occurredAt: event.createdAt,
    actor: actor(event, context.userId),
    action: { code: event.action, label: actionLabel(event.action) },
    category: { code: event.category, label: categoryLabel(event.category) },
    target: event.entityId ? { type: targetType(event.action), label: event.entityId, id: event.entityId } : null,
    portfolios: event.portfolioIds.map((id) => ({
      id,
      name: portfolioName(context.portfolios, id),
    })),
    device: {
      label: auditDeviceLabel(event.device, journalDeviceLabels),
      forgotten: event.device?.forgotten ?? false,
    },
    result: { code: event.result, label: resultLabel(event.result) },
    ip: event.ip,
    userAgent: event.userAgent,
    metadata: event.metadata,
  };
}

export function toJournalEventViews(
  events: readonly AuditEvent[],
  context: JournalLabelContext,
): JournalEventView[] {
  return events.map((event) => toJournalEventView(event, context));
}
