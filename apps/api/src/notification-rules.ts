import {
  financialCategories,
  notificationCategories,
  type NotificationSchedule,
  type NotificationSettings,
  type NotificationType,
} from '@mintyflow/contracts';
import { activityAllowed, personalActivity, mandatoryCenter } from './activity-rules.js';
import { vacationAllows } from './notification-schedule.js';
import { localDate, quietNow } from './timezone.js';

type Preference = NotificationSettings['preferences'][number];
type Values = Preference['values'];
type Rule = NotificationSettings['effective'][number];
type Channel = Rule['channel'];
type Privacy = NonNullable<Values['privacy']>;
type Detail = NonNullable<Values['details']>[number];

export interface NotificationContext {
  preferences: readonly Preference[];
  schedule?: NotificationSchedule;
  timezone: string;
  now: Date;
  portfolioId?: string;
  email?: { available: boolean; connected: boolean };
  push?: { available: boolean; connected: boolean };
  telegram?: { available: boolean; connected: boolean };
  importance?: 'info' | 'normal' | 'important' | 'critical';
  daysUntil?: number;
  activity?: { own: boolean; affected: boolean };
  assignedToRecipient?: boolean;
  active?: boolean;
  hasAccess?: boolean;
  privacyLimits?: readonly { privacy: Privacy; details?: readonly Detail[] }[];
}

function key({ portfolioId, category, type, channel }: Preference['scope']) {
  return [portfolioId, category, type, channel].join('/');
}

export function mergePreferences(previous: readonly Preference[], changes: readonly Preference[]) {
  const result = new Map<string, Preference>();
  for (const { scope, values } of [...previous, ...changes]) {
    const id = key(scope);
    const merged = { ...result.get(id)?.values, ...values };
    for (const field of Object.keys(merged) as (keyof Values)[]) {
      if (merged[field] == null) delete merged[field];
    }
    if (Object.keys(merged).length) result.set(id, { scope, values: merged });
    else result.delete(id);
  }
  return [...result.values()];
}

const privacyLevels: Privacy[] = ['minimal', 'standard', 'detailed'];

function restrictDetails(values: Values, limits: NotificationContext['privacyLimits'] = []) {
  let privacy = values.privacy ?? 'minimal';
  let details = values.details ?? [];
  for (const limit of limits) {
    if (privacyLevels.indexOf(limit.privacy) < privacyLevels.indexOf(privacy)) privacy = limit.privacy;
    if (limit.details) details = details.filter((field) => limit.details?.includes(field));
  }
  values.privacy = privacy;
  values.details = privacy === 'detailed' ? details : [];
}

function disabled(values: Values) {
  return values.enabled === false || values.mode === 'off';
}

// Один снимок настроек для всех типов одного получателя и портфеля.
export function notificationRules(context: NotificationContext) {
  const { now, timezone, preferences, portfolioId, importance, schedule = {} } = context;
  const index = new Map(preferences.map((p) => [key(p.scope), p.values]));
  const read = (scope: Preference['scope']) => index.get(key(scope)) ?? {};
  const general = read({});
  const channels: NotificationSettings['channels'] = (
    ['center', 'toast', 'telegram', 'email', 'push'] as const
  ).map((channel) => {
    const values = read({ channel });
    const external = channel !== 'center' && channel !== 'toast';
    return {
      channel,
      available: !external || !!context[channel]?.available,
      connected: !external || !!context[channel]?.connected,
      enabled:
        !disabled(general) &&
        !disabled(values) &&
        (!external || values.enabled === true || values.mode === 'immediate'),
    };
  });

  const weeklyQuiet = (window: NonNullable<Values['weekly']>[number]) => {
    const { start, end, day } = window;
    if (!quietNow(now, timezone, start, end)) return false;
    const weekday = new Date(localDate(now, timezone)).getUTCDay() || 7;
    const morning = start > end && quietNow(now, timezone, '00:00', end);
    return day === (morning ? (weekday === 1 ? 7 : weekday - 1) : weekday);
  };
  function resolve(type: NotificationType, channel: Channel): Rule {
    const category = notificationCategories[type];
    const personal =
      (type !== 'digest' && personalActivity(type)) ||
      ['invitation', 'accessRevoked', 'portfolioDeleted'].includes(type);
    const external = channel !== 'center' && channel !== 'toast';
    const scheduled =
      type === 'digest' &&
      (channel === 'email' || channel === 'push') &&
      schedule.digests?.some((digest) => digest.channels.includes(channel));
    const values: Values = {
      enabled: true,
      mode: (external && !scheduled) || type in financialCategories ? 'off' : 'immediate',
      counter: 'all',
      onlyAssigned: false,
      ...(['upcoming', 'incomeExpected', 'seriesEnding', 'weekendShift', 'creditPayoffSoon'].includes(type) && {
        daysBefore: 2,
      }),
      ...(['lowBalance', 'negativeBalance', 'lowFree', 'cashGapRecovered', 'paymentShortfall'].includes(type) && {
        daysAhead: 7,
      }),
      ...(['budgetEnd', 'goalContribution'].includes(type) && { daysBefore: 0 }),
      ...(['amountChanged', 'dueChanged', 'planCancelled'].includes(type) && { excludeOwn: true }),
      ...(type === 'goalDue' && { daysBefore: 7 }),
      ...(type === 'incomeLate' && { delayDays: 0 }),
      ...(type === 'creditUsage' && { usagePercent: 80 }),
      ...(type === 'budgetThreshold' && { budgetThresholds: [80, 100] }),
      ...(type === 'goalMilestone' && { goalMilestones: [25, 50, 75] }),
      ...(type === 'dueToday' && { dueTime: '09:00' }),
      ...(type === 'cashGap' && { daysAhead: 7 }),
    };
    const reasons: Rule['reasons'] = [];
    const capability = channels.find((item) => item.channel === channel)!;
    const quietWindows = new Set<Values['quiet']>();
    let weeklyBlocked = false;
    let explicitMode = false;
    let optedIn = false;
    let portfolioDisabled = false;
    // До удаления применяются и старые исключения Telegram для этого портфеля.
    const scoped = !personal || (external && type === 'portfolioDeleted');
    for (const base of portfolioId && scoped ? [{}, { portfolioId }] : [{}]) {
      for (const event of [{}, { category }, { type }]) {
        for (const target of [{}, { channel }]) {
          const scope = { ...base, ...event, ...target };
          const layer = read(scope);
          if (scope.portfolioId && !scope.type && !scope.category && disabled(layer)) portfolioDisabled = true;
          if (layer.weekly?.some(weeklyQuiet)) weeklyBlocked = true;
          if (layer.quiet) quietWindows.add(layer.quiet);
          if (scope.channel && layer.mode) explicitMode = true;
          if (scope.type && (scope.channel === channel || (!scope.channel && !external)) && layer.mode)
            optedIn = layer.mode === 'immediate';
          Object.assign(values, layer);
        }
      }
    }
    if (type in financialCategories && !optedIn) values.mode = 'off';
    if (channel === 'center' && mandatoryCenter(type))
      return { type, channel, values: { ...values, enabled: true, mode: 'immediate' }, reasons, mode: 'immediate' };
    if (!activityAllowed(context, values)) reasons.push('threshold');
    if (!capability.enabled || disabled(values) || (channel !== 'telegram' && !vacationAllows(schedule, type, now)))
      reasons.push('disabled');
    if (portfolioDisabled) reasons.push('portfolioDisabled');
    if (!capability.available) reasons.push('unavailable');
    if (!capability.connected) reasons.push('unverified');
    if (!personal && context.hasAccess === false) reasons.push('noAccess');
    if (context.active === false) reasons.push('inactive');
    if (category === 'payments' && values.onlyAssigned && context.assignedToRecipient === false)
      reasons.push('notResponsible');
    if (
      type === 'upcoming' &&
      context.daysUntil !== undefined &&
      (context.daysUntil < 0 || context.daysUntil > (values.daysBefore ?? 2))
    )
      reasons.push('threshold');
    if (channel === 'toast') {
      if (resolve(type, 'center').mode === 'off') reasons.push('centerDisabled');
      const level = importance ?? (type === 'invitation' || type === 'upcoming' ? 'normal' : 'important');
      if ((level === 'normal' || level === 'info') && !explicitMode && !reasons.includes('threshold'))
        reasons.push('threshold');
    }
    if (channel !== 'center') {
      if (general.pause === 'indefinite' || (general.pause && Date.parse(general.pause) > now.getTime()))
        reasons.push('paused');
      const bypassQuiet =
        channel !== 'telegram' && importance === 'critical' && schedule.allowCriticalDuringQuiet === true;
      if (
        !bypassQuiet &&
        (weeklyBlocked || [...quietWindows].some((q) => q && quietNow(now, timezone, q.start, q.end)))
      )
        reasons.push('quietHours');
    }
    if (external) {
      const limit = read({ channel });
      restrictDetails(values, [
        ...(context.privacyLimits ?? []),
        {
          privacy: personal ? 'minimal' : (limit.privacy ?? 'minimal'),
          details: limit.details ?? [],
        },
      ]);
    }
    return { type, channel, values, reasons, mode: reasons.length ? 'off' : 'immediate' };
  }
  return { channels, resolve };
}
