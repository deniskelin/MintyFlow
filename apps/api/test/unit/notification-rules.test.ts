import { expect, test } from 'vitest';
import { mergePreferences, notificationRules, type NotificationContext } from '../../src/notification-rules.js';

const now = new Date('2026-12-29T19:00:00Z');
const context: NotificationContext = {
  now,
  timezone: 'Europe/Moscow',
  telegram: { available: true, connected: true },
  preferences: [
    { scope: { channel: 'telegram' }, values: { enabled: true } },
    { scope: { category: 'payments', channel: 'telegram' }, values: { mode: 'immediate', daysBefore: 2 } },
    { scope: { portfolioId: 'family' }, values: { daysBefore: 5 } },
    { scope: { portfolioId: 'work' }, values: { enabled: false } },
    { scope: { portfolioId: 'work', type: 'upcoming' }, values: { enabled: true } },
  ],
};
function rules(options: Partial<NotificationContext> = {}, changes: NotificationContext['preferences'] = []) {
  return notificationRules({ ...context, preferences: mergePreferences(context.preferences, changes), ...options })
    .resolve;
}

const external = ['telegram', 'email', 'push'] as const;
test.each(external)('Отключение %s сохраняет выбор типов и не затрагивает другие каналы', (disabled) => {
  const connected = { available: true, connected: true };
  const types = ['upcoming', 'newLogin', 'budgetExceeded'] as const;
  const preferences: NotificationContext['preferences'] = external.flatMap((channel) => [
    { scope: { channel }, values: { enabled: channel !== disabled } },
    ...types.map((type) => ({ scope: { channel, type }, values: { mode: 'immediate' as const } })),
  ]);
  const resolve = rules({ telegram: connected, email: connected, push: connected, preferences });
  for (const type of types) {
    for (const channel of external) {
      expect(resolve(type, channel)).toMatchObject({
        values: { mode: 'immediate' },
        mode: channel === disabled ? 'off' : 'immediate',
        reasons: channel === disabled ? ['disabled'] : [],
      });
    }
  }
  expect(resolve('newLogin', 'center').mode).toBe('immediate');
});

test('defaults keep external delivery opt-in and toast limited to important cards', () => {
  const resolve = rules({ preferences: [] });
  expect(resolve('cashGap', 'center')).toMatchObject({
    mode: 'immediate',
    values: { daysAhead: 7, counter: 'all' },
  });
  expect(resolve('dueToday', 'center').values.dueTime).toBe('09:00');
  expect(resolve('upcoming', 'toast').reasons).toContain('threshold');
  expect(rules({ importance: 'important' })('upcoming', 'toast').mode).toBe('immediate');
  expect(resolve('overdue', 'telegram').mode).toBe('off');
  expect(rules()('credit', 'telegram').mode).toBe('off');
});

test('four days ahead only the family portfolio qualifies, and channel and portfolio bans win', () => {
  const eligible = ['other', 'work', 'family'].filter((portfolioId) => {
    const rule = rules({ portfolioId, daysUntil: 4 })('upcoming', 'telegram');
    return rule.mode === 'immediate';
  });
  expect(eligible).toEqual(['family']);
  expect(rules({ portfolioId: 'work' })('upcoming', 'center').reasons).toContain('portfolioDisabled');
  expect(rules({ portfolioId: 'work' })('accessRevoked', 'center').mode).toBe('immediate');
  const resolve = rules({ portfolioId: 'family' }, [
    { scope: { channel: 'telegram' }, values: { enabled: false } },
  ]);
  expect(resolve('upcoming', 'telegram')).toMatchObject({
    mode: 'off',
    values: { daysBefore: 5 },
    reasons: ['disabled'],
  });
  expect(resolve('upcoming', 'center').mode).toBe('immediate');
});

test('field resets preserve siblings and restore category, type and portfolio precedence', () => {
  const scope = { portfolioId: 'family', type: 'upcoming' } as const;
  const changes: NotificationContext['preferences'] = [
    { scope: {}, values: { daysBefore: 1 } },
    { scope: { type: 'upcoming' }, values: { daysBefore: 3 } },
    { scope, values: { daysBefore: 7, onlyAssigned: true } },
  ];
  const options = { portfolioId: 'family' };
  expect(rules(options, changes)('upcoming', 'telegram').values.daysBefore).toBe(7);
  const reset = [...changes, { scope, values: { daysBefore: null } }];
  expect(rules(options, reset)('upcoming', 'telegram').values).toMatchObject({ daysBefore: 5, onlyAssigned: true });
  expect(
    rules(options, [...reset, { scope: { portfolioId: 'family' }, values: { daysBefore: null } }])(
      'upcoming',
      'telegram',
    ).values.daysBefore,
  ).toBe(3);
  expect(
    rules(options, [{ scope: { portfolioId: 'family' }, values: { daysBefore: null } }])('upcoming', 'telegram')
      .values.daysBefore,
  ).toBe(2);
});

test.each([
  ['18:59', false],
  ['19:00', true],
  ['21:00', true],
  ['04:59', true],
  ['05:00', false],
] as const)('quiet hours at %s UTC', (time, quiet) => {
  const resolve = rules({ now: new Date('2026-12-29T' + time + ':00Z') }, [
    { scope: {}, values: { quiet: { start: '22:00', end: '08:00' } } },
  ]);
  expect(resolve('overdue', 'telegram').reasons.includes('quietHours')).toBe(quiet);
  expect(resolve('overdue', 'toast').reasons.includes('quietHours')).toBe(quiet);
  expect(resolve('overdue', 'center').mode).toBe('immediate');
});

test('timezone changes affect both daily windows but not an absolute pause', () => {
  const changes: NotificationContext['preferences'] = [
    { scope: {}, values: { quiet: { start: '22:00', end: '08:00' }, pause: '2026-12-29T19:01:00Z' } },
    { scope: { channel: 'telegram' }, values: { quiet: { start: '11:00', end: '13:00' } } },
  ];
  expect(rules({}, changes)('overdue', 'telegram').reasons).toEqual(['paused', 'quietHours']);
  expect(rules({ timezone: 'UTC' }, changes)('overdue', 'telegram').reasons).toEqual(['paused']);
  const later = rules({ timezone: 'UTC', now: new Date('2026-12-30T12:00:00Z') }, changes);
  expect(later('overdue', 'telegram').reasons).toEqual(['quietHours']);
  expect(later('overdue', 'toast').mode).toBe('immediate');
  const paused = rules({}, [{ scope: {}, values: { pause: 'indefinite' } }]);
  expect(paused('overdue', 'toast').reasons).toEqual(['paused']);
  expect(paused('overdue', 'center').mode).toBe('immediate');
});

test('toast requires center, external delivery requires verified transport and respects privacy caps', () => {
  const changes: NotificationContext['preferences'] = [
    { scope: { channel: 'center' }, values: { enabled: false } },
    { scope: { channel: 'telegram' }, values: { privacy: 'detailed', details: ['amount', 'portfolio'] } },
  ];
  const resolve = rules({ privacyLimits: [{ privacy: 'detailed', details: ['amount'] }] }, changes);
  expect(resolve('overdue', 'toast').reasons).toContain('centerDisabled');
  expect(resolve('overdue', 'telegram')).toMatchObject({ mode: 'immediate', values: { details: ['amount'] } });
  const blocked = rules(
    {
      telegram: { available: false, connected: false },
      privacyLimits: [{ privacy: 'minimal' }, { privacy: 'standard' }],
    },
    changes,
  );
  expect(blocked('overdue', 'telegram')).toMatchObject({
    mode: 'off',
    reasons: ['unavailable', 'unverified'],
    values: { privacy: 'minimal', details: [] },
  });
});

test('rechecking the source after quiet hours blocks paid and inaccessible payments', () => {
  const changes: NotificationContext['preferences'] = [
    { scope: { category: 'payments' }, values: { onlyAssigned: true } },
  ];
  expect(rules({ active: false })('overdue', 'telegram').reasons).toContain('inactive');
  expect(rules({ hasAccess: false })('overdue', 'center').reasons).toContain('noAccess');
  expect(rules({ assignedToRecipient: false }, changes)('upcoming', 'center').reasons).toContain('notResponsible');
  expect(rules({ daysUntil: 2 })('upcoming', 'center').mode).toBe('immediate');
  expect(rules({ daysUntil: 3 })('upcoming', 'center').reasons).toContain('threshold');
});

test('a type cannot expand the channel privacy limit', () => {
  const resolve = rules({}, [
    { scope: { channel: 'telegram' }, values: { privacy: 'standard' } },
    { scope: { channel: 'telegram', type: 'overdue' }, values: { privacy: 'detailed', details: ['amount'] } },
  ]);
  expect(resolve('overdue', 'telegram').values).toMatchObject({ privacy: 'standard', details: [] });
});

test('detail overrides cannot disclose fields without an explicit channel allowance', () => {
  const resolve = rules({}, [
    {
      scope: { channel: 'telegram', type: 'overdue' },
      values: { privacy: 'detailed', details: ['amount', 'account'] },
    },
  ]);
  expect(resolve('overdue', 'telegram').values).toMatchObject({ privacy: 'minimal', details: [] });
});
test('overnight window belongs to its starting weekday and combines with channel restrictions', () => {
  const resolve = (time: string) =>
    rules({ now: new Date('2026-12-' + time + ':00+03:00') }, [
      { scope: {}, values: { weekly: [{ day: 2, start: '22:00', end: '08:00' }] } },
      { scope: { channel: 'telegram' }, values: { weekly: [{ day: 3, start: '07:00', end: '09:00' }] } },
    ]);
  for (const [time, quiet] of [
    ['29T21:59', false],
    ['29T22:00', true],
    ['30T07:59', true],
    ['30T08:00', false],
    ['31T07:59', false],
  ] as const) {
    expect(resolve(time)('overdue', 'toast').reasons.includes('quietHours')).toBe(quiet);
    expect(resolve(time)('overdue', 'center').mode).toBe('immediate');
  }
  expect(resolve('30T08:00')('overdue', 'telegram').reasons).toContain('quietHours');
  expect(resolve('30T09:00')('overdue', 'telegram').mode).toBe('immediate');
  for (const channel of ['email', 'push'] as const)
    expect(resolve('30T09:00')('overdue', channel)).toMatchObject({
      mode: 'off',
      values: { privacy: 'minimal', details: [] },
    });
});

test('прежняя подписка credit не включает новые причины или другие каналы', () => {
  const resolve = rules({}, [
    { scope: { channel: 'telegram', category: 'credit' }, values: { mode: 'immediate' } },
    { scope: { type: 'creditPaid', channel: 'center' }, values: { mode: 'immediate' } },
  ]);
  expect(resolve('credit', 'telegram').mode).toBe('immediate');
  expect(resolve('creditPaid', 'telegram').mode).toBe('off');
  expect(resolve('creditPaid', 'center').mode).toBe('immediate');
  expect(resolve('creditUsage', 'center').mode).toBe('off');
});

test('Обязательная безопасность действует только в центре и не включает внешние каналы', () => {
  const resolve = rules({ portfolioId: 'work', hasAccess: false }, [
    { scope: { category: 'security' }, values: { enabled: false } },
  ]);
  expect(resolve('newLogin', 'center').mode).toBe('immediate');
  expect(resolve('passkeyChanged', 'center').mode).toBe('immediate');
  expect(resolve('deviceUpdated', 'center').mode).toBe('off');
  expect(resolve('newLogin', 'telegram').mode).toBe('off');
  expect(resolve('newLogin', 'toast').mode).toBe('off');
  expect(resolve('syncError', 'center').mode).toBe('immediate');
});
