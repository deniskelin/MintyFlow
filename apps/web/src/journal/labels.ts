import { auditDeviceLabel } from '../audit-journal';
import type { AuditDevice, AuditEvent } from '../contracts';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { formatDateTime } from '../timezone';
import type {
  JournalActorType,
  JournalEventTarget,
  JournalEventView,
  JournalLabelContext,
  JournalPortfolioInput,
} from './types';

const actionEntries = Object.entries(settingsRu.auditUi.actions);
const categoryEntries = Object.entries(settingsRu.auditUi.categories);
const resultEntries = Object.entries(settingsRu.auditUi.results);
const metadataLabels: Record<string, string> = { ...settingsRu.journalUi.metadataLabels };
const methodLabels: Record<string, string> = { ...settingsRu.journalUi.methods };
const actionValueLabels: Record<string, string> = {
  ...ru.seriesActions,
  ...ru.batchActions,
  ...settingsRu.journalUi.metadataActions,
};
const roleValueLabels: Record<string, string> = { ...ru.roles };
const scopeValueLabels: Record<string, string> = { ...ru.seriesScopes };
const kindValueLabels: Record<string, string> = { ...ru.opTypes };

const extraActionLabels: Record<string, string> = {
  'envelope.save': 'Сохранение бюджета-конверта',
};

const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const uuidValuePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isoDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const sensitiveMetadataKey = /password|token|secret|hash|credential/i;

export const journalDeviceLabels = {
  forgotten: settingsRu.auditUi.deviceForgotten,
  none: ru.adminPanel.noDevice,
  other: settingsRu.auditUi.deviceOther,
};

export function shortId(value: string) {
  return value.slice(0, 8);
}

export function withoutFullIds(value: string) {
  return value.replace(uuidPattern, (match) => match.slice(0, 8));
}

export function isUuid(value: string) {
  return uuidValuePattern.test(value);
}

function findLabel(entries: [string, string][], value: string): string | undefined {
  const entry = entries.find(([key]) => key === value);
  return entry ? entry[1] : undefined;
}

export function labelFrom(entries: [string, string][], value: string) {
  return findLabel(entries, value) ?? value;
}

export function actionLabel(value: string) {
  return (
    findLabel(actionEntries, value) ?? extraActionLabels[value] ?? settingsRu.journalUi.unknownAction + ': ' + value
  );
}

export function categoryLabel(value: string) {
  return findLabel(categoryEntries, value) ?? settingsRu.journalUi.unknownCategory + ': ' + value;
}

export function resultLabel(value: string) {
  return findLabel(resultEntries, value) ?? value;
}

export function journalDateTime(value: string | null | undefined) {
  if (!value) return '—';
  const formatted = formatDateTime(value, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return formatted ? formatted.replace(',', '') : '—';
}

export function journalFullDateTime(value: string | null | undefined) {
  if (!value) return '—';
  const formatted = formatDateTime(value, {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return formatted ? formatted.replace(',', '') : '—';
}

export function journalIsoDateTime(value: string | null | undefined) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

export function portfolioName(portfolios: readonly JournalPortfolioInput[], id: string) {
  const name = portfolios.find((portfolio) => portfolio.id === id)?.name;
  return name ? withoutFullIds(name) : shortId(id);
}

export function deviceFilterLabel(devices: readonly AuditDevice[], value: string) {
  if (value === 'none') return ru.adminPanel.noDevice;
  if (value === 'forgotten') return ru.adminPanel.allForgottenDevices;
  const device = devices.find((item) => item.id === value);
  return device ? auditDeviceLabel(device, journalDeviceLabels) : shortId(value);
}

export function metadataLabel(key: string) {
  return metadataLabels[key] ?? humanizeKey(key);
}

function humanizeKey(key: string) {
  const humanized = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.-]+/g, ' ')
    .trim();
  return humanized || key;
}

export type JournalMetadataContext = {
  portfolios?: readonly JournalPortfolioInput[];
};

export type JournalMetadataEntry = {
  key: string;
  label: string;
  value: string;
};

function formatMetadataString(value: string, key: string, context: JournalMetadataContext) {
  if (key === 'method') return methodLabels[value] ?? value;
  if (key === 'role') return roleValueLabels[value] ?? value;
  if (key === 'scope') return scopeValueLabels[value] ?? value;
  if (key === 'action') return actionValueLabels[value] ?? value;
  if (key === 'kind') return kindValueLabels[value] ?? value;
  if (key === 'portfolioId' || key === 'portfolio') {
    return context.portfolios ? portfolioName(context.portfolios, value) : shortId(value);
  }
  if (isoDateTimePattern.test(value)) return journalDateTime(value);
  return value;
}

function formatMetadataItem(value: unknown, key: string, context: JournalMetadataContext): string {
  if (sensitiveMetadataKey.test(key)) return settingsRu.journalUi.hiddenValue;
  if (value === null || value === undefined || value === '') return settingsRu.journalUi.notRecorded;
  if (typeof value === 'boolean') return value ? settingsRu.journalUi.yes : settingsRu.journalUi.no;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return formatMetadataString(value, key, context);
  return JSON.stringify(value) ?? settingsRu.journalUi.emptyList;
}

export function formatMetadataValue(value: unknown, key = '', context: JournalMetadataContext = {}): string {
  if (sensitiveMetadataKey.test(key)) return settingsRu.journalUi.hiddenValue;
  if (Array.isArray(value)) {
    if (!value.length) return settingsRu.journalUi.emptyList;
    return value.map((item) => formatMetadataItem(item, key, context)).join(', ');
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) return settingsRu.journalUi.emptyList;
    return entries
      .map(
        ([entryKey, entryValue]) =>
          metadataLabel(entryKey) + ': ' + formatMetadataItem(entryValue, entryKey, context),
      )
      .join('; ');
  }
  return formatMetadataItem(value, key, context);
}

export function formatMetadata(
  metadata: Record<string, unknown> | null | undefined,
  context: JournalMetadataContext = {},
): JournalMetadataEntry[] {
  if (!metadata) return [];
  const entries = Object.entries(metadata);
  if (!entries.length) return [];
  const result: JournalMetadataEntry[] = [];
  const hasChange = metadata.before !== undefined && metadata.after !== undefined;
  if (hasChange) {
    result.push({
      key: 'change',
      label: settingsRu.journalUi.change,
      value:
        formatMetadataValue(metadata.before, 'before', context) +
        ' → ' +
        formatMetadataValue(metadata.after, 'after', context),
    });
  }
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    if (hasChange && (key === 'before' || key === 'after')) continue;
    const displayValue = sensitiveMetadataKey.test(key)
      ? settingsRu.journalUi.hiddenValue
      : formatMetadataValue(value, key, context);
    result.push({ key, label: metadataLabel(key), value: displayValue });
  }
  return result;
}

function actor(event: AuditEvent, userId: string): { type: JournalActorType; label: string } {
  if (!event.actorId) return { type: 'system', label: ru.adminPanel.actorSystem };
  if (event.actorId === userId) return { type: 'self', label: ru.adminPanel.actorSelf };
  return { type: 'admin', label: ru.adminPanel.actorAdmin };
}

type TargetTypeKey = keyof typeof settingsRu.journalUi.targetTypes;

const targetPrefixMap: Record<string, TargetTypeKey> = {
  operation: 'operation',
  account: 'account',
  goal: 'goal',
  envelope: 'envelope',
  scenario: 'scenario',
  snapshot: 'snapshot',
  template: 'template',
  series: 'series',
  credit: 'credit',
  loan: 'loan',
  transfer: 'transfer',
  invitation: 'invitation',
  member: 'member',
  type: 'type',
  category: 'category',
  portfolio: 'portfolio',
  calendar: 'calendar',
};

function targetTypeKey(action: string): TargetTypeKey {
  if (
    action === 'account.credentials' ||
    action === 'account.email' ||
    action === 'account.reset' ||
    action === 'account.delete'
  ) {
    return 'userAccount';
  }
  if (action.startsWith('admin.user.')) return 'user';
  if (action === 'admin.registration') return 'registration';
  if (action.startsWith('auth.')) return 'userAccount';
  if (action.startsWith('security.device.')) return 'device';
  if (action.startsWith('security.passkey.')) return 'passkey';
  if (action.startsWith('security.totp.')) return 'twoFactor';
  if (action === 'security.recovery_codes') return 'recoveryCodes';
  if (action === 'operations.import') return 'import';
  if (action.startsWith('profile.')) return 'profile';
  if (action.startsWith('telegram.')) return 'telegram';
  const separator = action.indexOf('.');
  const prefix = separator > 0 ? action.slice(0, separator) : action;
  return targetPrefixMap[prefix] ?? 'entity';
}

export function targetTypeLabel(action: string) {
  return settingsRu.journalUi.targetTypes[targetTypeKey(action)];
}

function targetLabel(
  entityId: string,
  event: AuditEvent,
  context: JournalLabelContext,
  typeLabel: string,
  key: TargetTypeKey,
) {
  if (key === 'device') {
    const metadataName = typeof event.metadata?.deviceName === 'string' ? event.metadata.deviceName.trim() : '';
    const deviceName = !event.device?.forgotten && event.device?.name ? event.device.name : '';
    const name = metadataName || deviceName;
    if (name) return typeLabel + ': ' + withoutFullIds(name);
    return typeLabel + ' · ' + shortId(entityId);
  }
  if (key === 'portfolio') {
    const portfolio = context.portfolios.find((item) => item.id === entityId);
    if (portfolio) return withoutFullIds(portfolio.name);
  }
  if (isUuid(entityId) || entityId.length > 8) return typeLabel + ' · ' + shortId(entityId);
  return typeLabel + ' · ' + entityId;
}

export function toJournalEventView(event: AuditEvent, context: JournalLabelContext): JournalEventView {
  const targetKey = targetTypeKey(event.action);
  const targetType = settingsRu.journalUi.targetTypes[targetKey];
  const target: JournalEventTarget | null = event.entityId
    ? {
        type: targetType,
        label: targetLabel(event.entityId, event, context, targetType, targetKey),
        id: event.entityId,
      }
    : null;
  return {
    id: event.id,
    occurredAt: event.createdAt,
    actor:
      context.global && event.actorId
        ? { type: 'user', label: shortId(event.actorId), id: event.actorId }
        : actor(event, context.userId),
    action: { code: event.action, label: actionLabel(event.action) },
    category: { code: event.category, label: categoryLabel(event.category) },
    target,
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
