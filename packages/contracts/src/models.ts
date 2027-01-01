import { envelopeListSchema, envelopeTemplateSchema } from './envelopes.js';
import { z } from 'zod';
import { accountTypeColorInputSchema, colorReferenceSchema } from './icon-colors.js';
import {
  accountBaseSchema,
  amountInputSchema,
  creditModeSchema,
  dateSchema,
  flagsSchema,
  idSchema,
  isoDateTimeSchema,
  journalKindSchema,
  moneySchema,
  optionalReferenceSchema,
  memberRoleSchema,
  operationKindSchema,
  roleSchema,
  transferKindSchema,
  unsignedMoneySchema,
  unsignedAmountInputSchema,
} from './primitives.js';

export const publicUserSchema = z.object({
  id: idSchema,
  email: z.string().nullable(),
  isAdmin: z.boolean(),
  timezone: z.string(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

export const scheduleUnitSchema = z.enum(['DAY', 'WEEK', 'MONTH', 'NTH', 'END', 'YEAR', 'DATES']);
export const scheduleSchema = z.object({
  start: dateSchema,
  unit: scheduleUnitSchema,
  interval: z.number(),
  weekdays: z.array(z.number()),
  days: z.array(z.number()),
  ordinal: z.number(),
  weekday: z.number(),
  offset: z.number(),
  months: z.array(z.number()),
  dates: z.array(dateSchema),
  count: z.number().optional(),
  until: dateSchema.optional(),
  missing: z.enum(['SKIP', 'LAST', 'CARRY']),
  weekend: z.enum(['KEEP', 'NEXT', 'PREVIOUS', 'NEAREST']),
  calendar: z.enum(['WEEK', 'RU']),
  shifts: z.array(z.object({ from: z.string(), days: z.number() })).optional(),
});
export type Schedule = z.infer<typeof scheduleSchema>;

export const scheduleInputSchema = z
  .object({
    start: dateSchema.refine((value) => value <= '9900-12-31', { message: 'start' }),
    unit: scheduleUnitSchema,
    interval: z.number().int().min(1).max(365).optional(),
    days: z.array(z.number().int().min(1).max(31)).min(1).max(31).optional(),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
    ordinal: z.union([z.literal(-1), z.number().int().min(1).max(5)]).optional(),
    weekday: z.number().int().min(1).max(7).optional(),
    offset: z.number().int().min(0).max(27).optional(),
    months: z.array(z.number().int().min(1).max(12)).min(1).max(12).optional(),
    dates: z.array(dateSchema).min(1).max(1000).optional(),
    count: z.number().int().min(1).max(100000).optional(),
    until: z.union([dateSchema, z.literal(''), z.null()]).optional(),
    missing: z.enum(['LAST', 'SKIP', 'CARRY']).optional(),
    weekend: z.enum(['KEEP', 'NEXT', 'PREVIOUS', 'NEAREST']).optional(),
    calendar: z.enum(['WEEK', 'RU']).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.unit === 'DATES') {
      if (!value.dates?.length) {
        ctx.addIssue({ code: 'custom', path: ['dates'], message: 'dates' });
      } else {
        for (const [index, date] of value.dates.entries()) {
          if (date < value.start || date > '9900-12-31') {
            ctx.addIssue({ code: 'custom', path: ['dates', index], message: 'dates' });
          }
        }
      }
    }
    if (value.until && (value.until < value.start || value.count !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['until'], message: 'until' });
    }
    if (value.unit === 'NTH' && value.missing === 'CARRY') {
      ctx.addIssue({ code: 'custom', path: ['missing'], message: 'missing' });
    }
  });
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;

export const tagInputSchema = z.string().refine(
  (value) => {
    const tag = value.trim().normalize().replace(/\s+/gu, ' ');
    return !!tag && tag.length <= 48 && !/[,#\p{Cc}]/u.test(tag);
  },
  { message: 'tag' },
);

export const tagsInputSchema = z.array(tagInputSchema).max(50);

export const operationNameInputSchema = z.string().refine(
  (value) => {
    const name = value.normalize().trim().replace(/\s+/gu, ' ');
    return !!name && name.length <= 120 && !/\p{Cc}/u.test(name);
  },
  { message: 'name' },
);

export const operationCommentInputSchema = z.string().refine(
  (value) => {
    const comment = value.trim();
    return comment.length <= 2000 && !comment.includes('\0');
  },
  { message: 'comment' },
);

export const bankNameInputSchema = z.string().refine(
  (value) => {
    const bank = value.normalize().trim().replace(/\s+/gu, ' ');
    return !!bank && bank.length <= 80 && !/\p{Cc}/u.test(bank);
  },
  { message: 'name' },
);

export const bankSchema = z.object({
  id: idSchema,
  name: z.string(),
});
export type Bank = z.infer<typeof bankSchema>;

export const bankInputSchema = z.object({ name: bankNameInputSchema });
export type BankInput = z.infer<typeof bankInputSchema>;

export const occurrenceSchema = z.object({
  slot: z.string(),
  scheduled: dateSchema,
  date: dateSchema,
  provisional: z.boolean(),
});
export type Occurrence = z.infer<typeof occurrenceSchema>;

export const seriesPlanSchema = z.object({
  name: z.string(),
  kind: journalKindSchema,
  amount: moneySchema,
  categoryId: z.string().nullable(),
  accountId: z.string().nullable(),
  comment: z.string(),
  tags: z.array(z.string()),
  payerId: z.string().nullable().optional(),
});
export type SeriesPlan = z.infer<typeof seriesPlanSchema>;

export const seriesVersionSchema = z.object({
  from: z.string(),
  plan: seriesPlanSchema,
  stopped: z.boolean().optional(),
});

export const seriesOperationSchema = z.object({
  slot: z.string(),
  due: dateSchema,
  accountId: z.string().nullable(),
  categoryId: z.string().nullable(),
  comment: z.string(),
  amount: moneySchema,
  payerId: z.string().nullable().optional(),
  exception: z.boolean(),
  cancelled: z.boolean(),
});

export const pauseSchema = z.object({
  from: dateSchema,
  until: dateSchema.optional(),
});

export const seriesSchema = z.object({
  id: idSchema,
  revision: z.number(),
  schedule: scheduleSchema,
  versions: z.array(seriesVersionSchema),
  pauses: z.array(pauseSchema),
  operations: z.array(seriesOperationSchema),
});
export type Series = z.infer<typeof seriesSchema>;

export const templateDataSchema = z.object({
  name: z.string(),
  amount: moneySchema,
  kind: operationKindSchema,
  accountId: z.string().nullable(),
  categoryId: z.string().nullable(),
  comment: z.string(),
  tags: z.array(z.string()),
  splits: z.array(z.object({ categoryId: z.string(), amount: moneySchema })),
  from: z.string().nullable().optional(),
  to: z.string().nullable().optional(),
  fee: moneySchema.optional(),
  feeAccount: z.string().nullable().optional(),
  interest: moneySchema.optional(),
});
export type TemplateData = z.infer<typeof templateDataSchema>;

export const templateSchema = z.object({ id: idSchema, name: z.string(), data: templateDataSchema });
export type Template = z.infer<typeof templateSchema>;

export const drawTypeSchema = z.enum(['FIXED', 'PERCENT', 'FREE', 'AVAILABLE', 'INTEREST_FREE', 'BOTH', 'PAYMENT']);
export const drawSchema = z.object({
  group: idSchema,
  destination: idSchema,
  date: dateSchema.optional(),
  offset: z.number(),
  kind: drawTypeSchema,
  condition: z.enum(['FULL', 'ANY', 'AMOUNT', 'NONE']),
  applyFee: z.boolean(),
  threshold: unsignedMoneySchema,
  value: unsignedMoneySchema,
});
export type Draw = z.infer<typeof drawSchema>;

export const drawCheckSchema = z.enum(['FULL', 'ANY', 'AMOUNT', 'NONE']);

export const interestLimitSchema = z.union([
  z.literal('LINKED'),
  z.object({
    start: dateSchema,
    period: z.enum(['MONTH', 'YEAR', 'CYCLE', 'MONTH_DAY', 'DAYS', 'MANUAL', 'ONCE']),
    days: z.number().int().min(1).max(3660),
    cycle: z.number().int().min(1).max(366),
    monthDay: z.number().int().min(1).max(31).default(1),
    cap: unsignedAmountInputSchema,
    applies: z
      .array(z.enum(['WITHDRAW', 'TRANSFER']))
      .min(1)
      .max(2),
    reset: dateSchema.optional(),
    used: unsignedAmountInputSchema.optional(),
  }),
]);

export const recurringDrawSchema = z.object({
  day: z.number().int().min(1).max(31),
  destination: idSchema,
});

export const creditPolicySchema = z.object({
  annual: z.number(),
  interest: unsignedMoneySchema.or(z.literal('')),
  paymentDue: dateSchema.or(z.literal('')),
  reminders: z.array(z.number()),
  graceDays: z.array(z.number()),
  alerts: z.array(z.string()),
  draws: z.array(drawSchema),
  recurringDraw: recurringDrawSchema.nullable().default(null),
  period: z.enum(['MONTH', 'YEAR', 'CYCLE', 'MONTH_DAY', 'DAYS', 'MANUAL', 'ONCE']),
  days: z.number(),
  cycle: z.number(),
  monthDay: z.number().int().min(1).max(31).default(1),
  cap: unsignedMoneySchema,
  paidCap: unsignedMoneySchema.default('0'),
  feeRate: z.number(),
  low: unsignedMoneySchema,
  high: unsignedMoneySchema,
  basis: z.enum(['EXCESS', 'ALL']),
  reset: dateSchema.optional(),
  used: unsignedMoneySchema.optional(),
  applies: z.array(z.string()),
  interestLimit: interestLimitSchema.optional(),
  mode: z.enum(['MANUAL', 'CYCLE', 'CALENDAR', 'FIRST', 'EACH']),
  manual: z.array(
    z.object({
      due: dateSchema,
      amount: unsignedMoneySchema,
      minimum: unsignedMoneySchema.optional(),
      asOf: dateSchema.optional(),
    }),
  ),
  start: dateSchema,
  grace: z.number(),
  closingDay: z.number().int().min(1).max(31).default(1),
  paymentDay: z.number().int().min(1).max(31).default(11),
  eligible: z.array(z.string()),
  strategy: z.enum(['GRACE', 'MIN', 'FULL', 'FIXED', 'PERCENT']),
  minimum: unsignedMoneySchema,
  rate: z.number(),
  minimumCap: z.number().int().min(0).max(10000).default(0),
  minimumStep: unsignedMoneySchema.default('0'),
  percent: z.number(),
  fixed: unsignedMoneySchema,
  leadDays: z.number().int().min(0).max(730).default(0),
  source: z.string().nullable(),
  planning: z.enum(['AUTO', 'OFFER', 'ONLY']),
  targets: z.record(idSchema, dateSchema),
});
export type CreditPolicy = z.infer<typeof creditPolicySchema>;

export const creditReportBillSchema = z.object({
  due: dateSchema,
  amount: moneySchema,
  paid: moneySchema,
  minimum: moneySchema,
  target: moneySchema,
  covered: moneySchema,
  remaining: moneySchema,
  late: z.boolean().default(false),
});

const withdrawalUsageSchema = z.object({
  used: moneySchema,
  free: moneySchema,
  next: z.string(),
  planned: moneySchema,
  after: moneySchema,
});
export const creditReportSchema = z.object({
  withdrawalUsage: z.object({ fee: withdrawalUsageSchema, interest: withdrawalUsageSchema.nullable() }).optional(),
  draws: z.array(
    z.object({
      date: dateSchema,
      blocked: z.boolean(),
      group: idSchema,
      value: moneySchema,
      fee: moneySchema,
      over: z.boolean(),
    }),
  ),
  usage: z.object({
    used: moneySchema,
    free: moneySchema,
    next: z.string(),
    exceeded: z.boolean(),
  }),
  links: z.array(z.object({ group: idSchema, date: dateSchema, amount: moneySchema })),
  debt: moneySchema,
  available: moneySchema,
  minimum: moneySchema,
  interest: moneySchema,
  costs: z.array(z.object({ date: dateSchema, fee: moneySchema, interest: moneySchema })),
  alerts: z.array(z.string()),
  id: idSchema,
  bills: z.array(creditReportBillSchema),
  payments: z.array(z.object({ group: idSchema, date: dateSchema, amount: moneySchema })),
});
export type CreditReport = z.infer<typeof creditReportSchema>;

export const statementBillValuesSchema = z.object({
  due: dateSchema,
  grace: unsignedMoneySchema,
  minimum: unsignedMoneySchema,
});

export const statementValuesSchema = z.object({
  debt: unsignedMoneySchema,
  available: unsignedMoneySchema,
  minimum: unsignedMoneySchema,
  interest: unsignedMoneySchema,
  free: unsignedMoneySchema,
  due: dateSchema,
  grace: unsignedMoneySchema,
  bills: z.array(statementBillValuesSchema).optional(),
});
export type StatementBillValues = z.infer<typeof statementBillValuesSchema>;
export type StatementValues = z.infer<typeof statementValuesSchema>;

export const statementComparisonSchema = z.object({
  previous: statementValuesSchema,
  current: statementValuesSchema,
  charged: z.boolean(),
});
export type StatementComparison = z.infer<typeof statementComparisonSchema>;

export const statementSchema = z.object({
  previous: statementValuesSchema,
  current: statementValuesSchema,
  date: dateSchema,
  charged: z.boolean(),
  at: isoDateTimeSchema,
  userId: idSchema.optional(),
});
export type Statement = z.infer<typeof statementSchema>;

export const ruleOutputSchema = z.object({
  since: dateSchema,
  free: z.boolean().nullable(),
  savings: z.boolean().nullable(),
  net: z.boolean().nullable(),
  creditMode: creditModeSchema,
});
export type RuleOutput = z.infer<typeof ruleOutputSchema>;

export const accountTypeSchema = z.object({
  id: idSchema,
  name: z.string().nullable(),
  base: accountBaseSchema,
  color: z.string().nullable(),
  icon: z.string().nullable(),
  flags: flagsSchema,
});
export type AccountType = z.infer<typeof accountTypeSchema>;

const yieldFields = { annualBp: z.number().int().min(0).max(100000), compound: z.boolean() };
export const productTermsSchema = z.discriminatedUnion('base', [
  z.object({
    base: z.literal('DEBIT'),
    fee: unsignedAmountInputSchema,
    period: z.enum(['MONTH', 'YEAR']),
    waiver: z.string().max(300),
  }),
  z.object({ base: z.literal('SAVINGS'), ...yieldFields, method: z.enum(['DAILY', 'MINIMUM']) }),
  z.object({ base: z.literal('DEPOSIT'), ...yieldFields, maturity: dateSchema, renew: z.boolean() }),
  z.object({
    base: z.literal('BROKERAGE'),
    method: z.enum(['MARKET', 'COST']),
    market: unsignedAmountInputSchema,
    cost: unsignedAmountInputSchema,
    asOf: dateSchema,
  }),
]);
export type ProductTerms = z.infer<typeof productTermsSchema>;
export const appearanceSchema = z.object({
  icon: z.string().nullish(),
  color: z.string().nullish(),
});

export const fxSchema = z.object({
  version: z.literal(1),
  plansCreated: z.number().int().optional(),
  plans: z
    .array(
      z.object({
        id: idSchema,
        kind: z.enum(['INCOME', 'EXPENSE']),
        name: z.string(),
        date: dateSchema,
        minor: moneySchema,
        rub: moneySchema,
        micros: moneySchema,
        rateDate: dateSchema,
        revision: z.number().int(),
      }),
    )
    .optional(),
  rates: z.array(z.object({ currency: z.string(), date: dateSchema, micros: z.string().regex(/^[1-9]\d{0,11}$/) })),
  entries: z.array(
    z.object({
      id: z.string(),
      date: dateSchema,
      kind: z.string(),
      minor: moneySchema,
      rub: moneySchema,
      micros: z.string(),
      rateDate: dateSchema,
      name: z.string(),
      revision: z.number().int().optional(),
      peer: z.string().optional(),
      peerRub: moneySchema.optional(),
      peerAccountId: idSchema.optional(),
      group: idSchema.optional(),
    }),
  ),
});
export type CurrencyBook = z.infer<typeof fxSchema>;

export function validCurrencyBook(account: {
  currency: string;
  opening: string;
  fx?: CurrencyBook | null | undefined;
}) {
  if (account.currency === 'RUB') return !account.fx;
  return (
    !!account.fx &&
    account.fx.entries[0]?.kind === 'OPEN' &&
    account.fx.rates.some((r) => r.currency === account.currency && r.date <= account.opening) &&
    account.fx.rates.every((r) => r.currency === account.currency)
  );
}
export const accountObjectSchema = z.object({
  ...appearanceSchema.shape,
  productTerms: productTermsSchema.nullish(),
  id: idSchema,
  typeId: idSchema,
  name: z.string(),
  bank: bankSchema.nullable(),
  currency: z.string(),
  fx: fxSchema.nullish(),
  opening: dateSchema,
  overdueIncome: z.boolean(),
  overdueExpense: z.boolean(),
  forbidNegative: z.boolean(),
  archivedOn: dateSchema.nullable(),
  credit: creditPolicySchema.nullable(),
  creditRevision: z.number(),
  statements: z.array(statementSchema),
  createdAt: isoDateTimeSchema,
  base: accountBaseSchema,
  balance: moneySchema,
  limit: moneySchema,
  flags: flagsSchema,
  rule: ruleOutputSchema.optional(),
});
export const accountSchema = accountObjectSchema.refine(validCurrencyBook);
export type Account = z.infer<typeof accountSchema>;

export const portfolioTotalsSchema = z.object({
  free: moneySchema,
  net: moneySchema,
  savings: moneySchema,
  borrowed: moneySchema,
});
export type PortfolioTotals = z.infer<typeof portfolioTotalsSchema>;

export const categorySchema = z.object({
  ...appearanceSchema.shape,
  id: idSchema,
  name: z.string(),
  archived: z.boolean(),
});
export type Category = z.infer<typeof categorySchema>;

export const shortfallSchema = z.object({ accountId: idSchema, amount: moneySchema });

export const entryPartSchema = z.object({
  kind: operationKindSchema,
  accountId: idSchema.nullable(),
  portfolioId: idSchema,
  delta: moneySchema,
});

export const splitAmountSchema = z.object({ categoryId: z.string().nullable(), amount: moneySchema });

export const entrySchema = z.object({
  id: idSchema,
  paymentId: z.string().nullable().optional(),
  revision: z.number().int().nonnegative().optional(),
  position: moneySchema,
  group: z.string().nullable(),
  batch: z.string().nullable(),
  loanPenalty: moneySchema.optional(),
  paid: moneySchema,
  outstanding: moneySchema,
  kind: operationKindSchema,
  actual: z.boolean(),
  accountId: idSchema.nullable(),
  date: dateSchema,
  at: dateSchema,
  delta: moneySchema,
  shortfalls: z.array(shortfallSchema),
  parts: z.array(entryPartSchema),
  included: z.boolean(),
  income: moneySchema,
  expense: moneySchema,
  free: moneySchema,
  follows: z.string().nullable(),
  seriesId: z.string().nullable(),
  slot: z.string().nullable(),
  scheduled: dateSchema.nullable(),
  provisional: z.boolean(),
  exception: z.boolean(),
  tags: z.array(z.string()),
  allocations: z.array(splitAmountSchema),
  splits: z.array(splitAmountSchema),
  sourceId: z.string().nullable(),
  cancelled: z.boolean(),
  transfer: transferKindSchema.nullable(),
  detached: z.boolean(),
  portfolioId: idSchema,
  planned: dateSchema,
  name: z.string(),
  categoryId: z.string().nullable(),
  comment: z.string(),
  amount: moneySchema,
  payerId: idSchema.nullable().optional(),
});
export type Entry = z.infer<typeof entrySchema>;

export const projectedStepSchema = z.object({
  id: idSchema,
  batch: z.string().nullable(),
  actual: z.boolean(),
  balance: moneySchema,
  free: moneySchema,
  change: moneySchema,
});

export const projectionExtras = {
  steps: z.array(projectedStepSchema),
  balances: z.record(z.string(), moneySchema),
  freeLow: moneySchema,
  freeOpen: moneySchema,
  inflow: moneySchema,
  outflow: moneySchema,
};

export const projectionDaySchema = z.object({
  date: dateSchema,
  open: moneySchema,
  low: moneySchema,
  close: moneySchema,
  income: moneySchema,
  expense: moneySchema,
  steps: z.array(projectedStepSchema).optional(),
  balances: z.record(z.string(), moneySchema).optional(),
  freeLow: moneySchema.optional(),
  freeOpen: moneySchema.optional(),
  inflow: moneySchema.optional(),
  outflow: moneySchema.optional(),
});

export const projectionDayListSchema = z.array(projectionDaySchema);

export const detailedProjectionDaySchema = z.object({
  date: dateSchema,
  open: moneySchema,
  low: moneySchema,
  close: moneySchema,
  income: moneySchema,
  expense: moneySchema,
  ...projectionExtras,
});
export type ProjectionDay = z.infer<typeof detailedProjectionDaySchema>;
export type AnyProjectionDay = z.infer<typeof projectionDaySchema>;

export const portfolioCalendarSchema = z.object({
  loaded: z.boolean(),
  available: z.boolean(),
  offer: z.boolean(),
  changes: z.array(z.object({ name: z.string(), before: z.string(), after: z.string() })),
});

export const portfolioMemberSchema = z.object({
  id: idSchema,
  role: memberRoleSchema,
  email: z.string(),
});
export type PortfolioMember = z.infer<typeof portfolioMemberSchema>;

export const portfolioPayerSchema = z.object({
  id: idSchema,
  name: z.string(),
});
export type PortfolioPayer = z.infer<typeof portfolioPayerSchema>;

export const portfolioIconGroups = {
  finance: [
    'wallet',
    'coins',
    'piggyBank',
    'landmark',
    'creditCard',
    'banknote',
    'vault',
    'receipt',
    'handCoins',
    'calculator',
  ],
  business: [
    'briefcase',
    'chart',
    'trendingUp',
    'chartPie',
    'building2',
    'store',
    'laptop',
    'handshake',
    'factory',
    'presentation',
  ],
  family: ['home', 'users', 'baby', 'pawPrint', 'keyRound', 'sofa', 'hammer', 'washingMachine', 'lamp', 'droplets'],
  transport: ['car', 'bus', 'trainFront', 'bike', 'truck', 'fuel', 'ship', 'tramFront', 'carTaxiFront', 'wrench'],
  travel: ['plane', 'luggage', 'hotel', 'map', 'compass', 'tent', 'mountain', 'treePalm', 'camera', 'tickets'],
  shopping: ['shoppingCart', 'shoppingBag', 'shirt', 'gem', 'gift', 'utensils', 'coffee', 'pizza', 'apple', 'cake'],
  health: [
    'heart',
    'heartPulse',
    'pill',
    'stethoscope',
    'hospital',
    'dumbbell',
    'footprints',
    'volleyball',
    'activity',
    'shieldPlus',
  ],
  learning: [
    'graduationCap',
    'bookOpen',
    'school',
    'pencil',
    'languages',
    'lightbulb',
    'smartphone',
    'monitor',
    'wifi',
    'code',
  ],
  leisure: [
    'gamepad2',
    'music',
    'clapperboard',
    'palette',
    'guitar',
    'theater',
    'headphones',
    'partyPopper',
    'tv',
    'puzzle',
  ],
  goals: ['target', 'star', 'trophy', 'rocket', 'flag', 'crown', 'sun', 'moon', 'sprout', 'umbrella'],
} as const;
const featuredIconSchema = z.enum(Object.values(portfolioIconGroups).flat());
export type PortfolioIconName = z.infer<typeof featuredIconSchema>;
export const portfolioIconSchema = z.union([
  featuredIconSchema,
  z.string().regex(/^lucide:[A-Z][a-zA-Z0-9]{0,79}$/),
]);
export const appearanceInputSchema = z.object({
  icon: portfolioIconSchema.nullish(),
  color: colorReferenceSchema.nullish(),
});

export const portfolioPresentSchema = z.object({
  id: idSchema,
  name: z.string(),
  color: z.string(),
  icon: z.string().optional(),
  minimum: moneySchema,
  archived: z.boolean(),
  calendar: portfolioCalendarSchema,
  series: z.array(seriesSchema),
  templates: z.array(templateSchema),
  categories: z.array(categorySchema),
  cancelledTransfers: z.number(),
  rows: z.array(entrySchema),
  banks: z.array(bankSchema),
  types: z.array(accountTypeSchema),
  accounts: z.array(accountSchema),
  totals: portfolioTotalsSchema,
  role: roleSchema,
  members: z.array(portfolioMemberSchema).optional(),
  payers: z.array(portfolioPayerSchema).optional(),
  invites: z.number().optional(),
  hasGoals: z.boolean().optional(),
  envelopeTemplate: envelopeTemplateSchema.optional(),
  envelopes: envelopeListSchema,
  credits: z.array(creditReportSchema),
  loanRules: z
    .record(
      z.string(),
      z.object({
        priority: z.enum(['FEE', 'INTEREST', 'PRINCIPAL']).optional(),
        flatPenalty: z.string().optional(),
        dailyPenalty: z.string().optional(),
      }),
    )
    .optional(),
});
export type Portfolio = z.infer<typeof portfolioPresentSchema>;

const interest = z.enum(['expenses', 'planning', 'loans', 'savings', 'family', 'analytics']);
const interests = z.array(interest).max(6);
const step = z.enum(['goals', 'portfolio', 'account', 'income', 'expense', 'loan', 'forecast']);
const revision = z.number().int().nonnegative();
export const introSchema = z.object({
  revision,
  status: z.enum(['active', 'later', 'skipped', 'finished']),
  goals: interests,
  completed: z.array(step),
  portfolioId: idSchema.optional(),
  links: z.partialRecord(step, idSchema),
  hidden: z.boolean(),
  family: z.boolean(),
  tour: z.enum(['completed', 'skipped']).optional(),
});
export type Intro = z.infer<typeof introSchema>;
const hintSchema = z.enum([
  'accounts',
  'operations',
  'forecast',
  'analytics',
  'credits',
  'recurring',
  'budgets',
  'savings',
  'family',
  'import',
  'disabled',
]);
export type Hint = z.infer<typeof hintSchema>;
export const introInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('welcome'), id: idSchema }),
  z.object({ action: z.literal('hint'), hint: hintSchema }),
  z.object({ action: z.literal('hints'), enabled: z.boolean() }),
  z.object({ action: z.literal('hints-reset') }),
  z.object({ action: z.literal('tour'), status: z.enum(['completed', 'skipped']) }),
  z.object({ revision, action: z.enum(['start', 'later', 'skip', 'next', 'finish', 'hide']) }),
  z.object({ revision, action: z.literal('goals'), goals: interests }),
  z.object({ revision, action: z.literal('portfolio'), id: idSchema.optional(), family: z.boolean() }),
]);
export type IntroInput = z.infer<typeof introInputSchema>;

export function introSteps(goals: Intro['goals']) {
  const steps: Intro['completed'] = ['goals'];
  if (goals.includes('family')) steps.push('portfolio');
  steps.push('account');
  if (!goals.length || goals.some((g) => g !== 'loans' && g !== 'expenses')) steps.push('income');
  if (!goals.length || goals.some((g) => g !== 'loans')) steps.push('expense');
  if (!goals.length || goals.includes('loans')) steps.push('loan');
  steps.push('forecast');
  return steps;
}
export function introStep(state: Intro) {
  return introSteps(state.goals).find((s) => !state.completed.includes(s));
}
export function introProgress(state: Intro) {
  const steps = introSteps(state.goals);
  const current = steps.findIndex((s) => !state.completed.includes(s));
  return { step: current < 0 ? steps.length : current + 1, total: steps.length };
}

export const workspaceDataSchema = z.object({
  welcomeId: idSchema.optional(),
  seenHints: z.array(hintSchema).optional(),
  intro: introSchema.optional(),
  onboarded: z.boolean(),
  trash: z.array(z.object({ id: idSchema, name: z.string(), purgeAt: isoDateTimeSchema })),
  summary: portfolioTotalsSchema,
  rows: z.array(entrySchema),
  allSelected: z.boolean(),
  selection: z.array(idSchema),
  portfolios: z.array(portfolioPresentSchema),
});
export type WorkspaceData = z.infer<typeof workspaceDataSchema>;

export const accountBalanceQuerySchema = z.object({ date: dateSchema });
export const accountBalanceResponseSchema = z.object({
  accountId: idSchema,
  date: dateSchema,
  balance: moneySchema,
});
export type AccountBalance = z.infer<typeof accountBalanceResponseSchema>;

export const taskIdSchema = z.object({ taskId: z.string() });
export const categoryInputSchema = z.object({
  ...appearanceInputSchema.shape,
  name: z.string(),
  archived: z.boolean().optional(),
});
export const portfolioSettingsInputSchema = z.object({
  name: z.string(),
  color: colorReferenceSchema.optional(),
  icon: portfolioIconSchema.optional(),
  minimum: z.string().optional(),
});

export const selectionInputSchema = z.object({ ids: z.array(z.string()) });
export const lifecycleInputSchema = z.object({
  action: z.string(),
  confirm: z.boolean().optional(),
  name: z.string().optional(),
});
export const invitationInputSchema = z.object({
  role: z.enum(['VIEWER', 'MANAGER']),
  recipientId: idSchema.optional(),
});
export const invitationReplySchema = z.strictObject({
  invitationId: idSchema,
  decision: z.enum(['accept', 'decline']),
});
export type InvitationReply = z.infer<typeof invitationReplySchema>;
export const acceptInputSchema = z.object({ token: z.string() });
export const memberActionInputSchema = z.object({ action: z.string() });

export const typeFlagsInputSchema = z.object({
  since: z.string(),
  free: z.boolean(),
  savings: z.boolean(),
  net: z.boolean(),
});

export const accountRuleChoiceSchema = z.boolean().nullable().optional();
export const accountInputSchema = z.object({
  micros: z
    .string()
    .regex(/^[1-9]\d{0,11}$/)
    .optional(),
  movement: z
    .object({
      kind: z.enum([
        'RATE',
        'INCOME',
        'EXPENSE',
        'TRANSFER_IN',
        'TRANSFER_OUT',
        'PLAN_INCOME',
        'PLAN_EXPENSE',
        'EXECUTE',
      ]),
      planId: idSchema.optional(),
      revision: z.number().int().positive(),
      minor: z
        .string()
        .regex(/^[1-9]\d{0,16}$/)
        .optional(),
      other: z.string().uuid().optional(),
      received: z
        .string()
        .regex(/^[1-9]\d{0,16}$/)
        .optional(),
    })
    .optional(),
  ...appearanceInputSchema.shape,
  renameOnly: z.boolean().optional(),
  edit: z
    .discriminatedUnion('section', [
      z.object({
        section: z.literal('limit'),
        value: unsignedAmountInputSchema,
        revision: z.number().int().nonnegative(),
      }),
      z.object({ section: z.literal('product'), value: productTermsSchema.nullable() }),
      z.object({
        section: z.literal('forecast'),
        overdueIncome: z.boolean(),
        overdueExpense: z.boolean(),
        forbidNegative: z.boolean(),
      }),
      z.object({ section: z.literal('rules') }),
    ])
    .optional(),
  introLoan: z
    .object({
      sourceId: idSchema,
      firstDue: dateSchema,
      months: z.number().int().min(1).max(1200),
      annualBp: z.number().int().min(0).max(99999999).optional(),
      payment: amountInputSchema.optional(),
    })
    .optional(),
  introRevision: revision.optional(),
  name: z.string(),
  bankId: idSchema.nullable().optional(),
  creditMode: creditModeSchema.nullable().optional(),
  free: accountRuleChoiceSchema,
  savings: accountRuleChoiceSchema,
  net: accountRuleChoiceSchema,
  overdueIncome: z.boolean().nullable().optional(),
  overdueExpense: z.boolean().nullable().optional(),
  forbidNegative: z.boolean().nullable().optional(),
  since: z.string().optional(),
  typeId: z.string().optional(),
  currency: z.string().optional(),
  opening: z.string().optional(),
  balance: z.string().optional(),
  limit: z.string().optional(),
});

export const typeInputSchema = typeFlagsInputSchema.extend({
  base: accountBaseSchema.optional(),
  color: accountTypeColorInputSchema.optional(),
  icon: z.string().optional(),
  name: z.string().optional(),
});

export const reconcileInputSchema = z.object({
  date: z.string(),
  balance: z.string(),
  expected: z.string().nullable().optional(),
  comment: z.string().optional(),
});

export const archivePlanDecisionSchema = z.object({
  id: z.string(),
  action: z.enum(['MOVE', 'UNASSIGN', 'CANCEL']),
  accountId: z.string().optional(),
});

export const archiveAccountInputSchema = z.object({
  action: z.string(),
  date: z.string().optional(),
  plans: z.array(archivePlanDecisionSchema).optional(),
});

export const createOperationInputSchema = z.object({
  id: idSchema.optional(),
  kind: z.string(),
  date: z.string(),
  amount: z.string(),
  categoryId: optionalNullable().optional(),
  name: z.string().optional(),
  comment: z.string().optional(),
  done: z.boolean().optional(),
  accountId: optionalNullable().optional(),
  allowNegative: z.boolean().optional(),
  splits: z.array(z.object({ categoryId: z.string(), amount: z.string() })).optional(),
  tags: z.array(z.string()).optional(),
  payerId: optionalNullable().optional(),
  baseRevisions: z.record(idSchema, z.number().int().nonnegative()).optional(),
});
export const operationPayerInputSchema = z.object({ payerId: optionalNullable() });
export type OperationPayerInput = z.infer<typeof operationPayerInputSchema>;

export const editOperationInputSchema = z.object({
  paymentId: idSchema,
  kind: z.string().optional(),
  date: z.string(),
  amount: z.string(),
  accountId: optionalNullable().optional(),
  allowNegative: z.boolean().optional(),
  categoryId: optionalNullable().optional(),
  name: z.string().optional(),
  comment: z.string().optional(),
  tags: z.array(z.string()).optional(),
  splits: z.array(z.object({ categoryId: z.string(), amount: z.string() })).optional(),
  expectedPaid: z.string().optional(),
  revision: z.number().int().nonnegative().optional(),
});
export type EditOperationInput = z.infer<typeof editOperationInputSchema>;

function optionalNullable() {
  return idSchema.nullable().or(z.literal(''));
}

export const orderInputSchema = z.object({
  first: idSchema,
  second: idSchema,
  firstPosition: z.string(),
  secondPosition: z.string(),
});

export const remainderSchema = z.object({
  expectedPaid: z.string().optional(),
  remainder: z.enum(['FINISH', 'KEEP', 'MOVE']).optional(),
  nextDate: z.string().optional(),
  baseRevisions: z.record(idSchema, z.number().int().nonnegative()).optional(),
});

export const confirmOperationInputSchema = remainderSchema.extend({
  date: z.string(),
  amount: z.string(),
  accountId: optionalNullable().optional(),
  allowNegative: z.boolean().optional(),
});

export const refundInputSchema = remainderSchema.extend({
  id: idSchema.optional(),
  date: z.string(),
  amount: z.string(),
  accountId: optionalNullable().optional(),
  cancelRemainder: z.boolean().optional(),
});

export const transferInputSchema = z.object({
  group: idSchema.optional(),
  date: z.string(),
  amount: z.string(),
  transfer: z.string(),
  from: idSchema,
  to: idSchema,
  rate: z.string().optional(),
  fee: z.string().optional(),
  feeAccount: optionalNullable().optional(),
  interest: z.string().optional(),
  done: z.boolean().optional(),
  allowNegative: z.boolean().optional(),
  creditTransfer: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
});

export const transferConfirmInputSchema = remainderSchema.extend({
  loanRevision: z.number().int().nonnegative().optional(),
  allocation: z.object({ principal: moneySchema, interest: moneySchema, fee: moneySchema }).optional(),
  bankPenalty: moneySchema.optional(),
  date: z.string(),
  amount: z.string(),
  cancelRemainder: z.boolean().optional(),
  from: optionalNullable().optional(),
  allowNegative: z.boolean().optional(),
  accountId: optionalNullable().optional(),
});

export const templateInputSchema = z.object({ name: z.string() });

export const batchInputSchema = z.looseObject({
  action: z.string().optional(),
  items: z
    .array(
      z.looseObject({
        id: idSchema,
        date: z.string().optional(),
        paid: z.string().optional(),
        accountId: z.string().nullable().optional(),
      }),
    )
    .optional(),
  days: z.number().optional(),
  accountId: optionalNullable().optional(),
  categoryId: optionalNullable().optional(),
  tag: z.string().optional(),
  allowNegative: z.boolean().optional(),
});

export const historyLifecycleInputSchema = z.object({
  action: z.enum(['RESTORE', 'TRASH']),
  ids: z.array(idSchema),
});

export const importRowManualSchema = z.object({
  category: z.boolean().optional(),
  tags: z.boolean().optional(),
});
export type ImportRowManual = z.infer<typeof importRowManualSchema>;

export const importRowSchema = z.object({
  kind: z.enum(['INCOME', 'EXPENSE']),
  date: dateSchema,
  amount: amountInputSchema,
  accountId: optionalNullable().optional(),
  categoryId: optionalNullable().optional(),
  name: operationNameInputSchema.optional(),
  comment: operationCommentInputSchema.optional(),
  done: z.boolean().optional(),
  allowNegative: z.boolean().optional(),
  tags: tagsInputSchema.optional(),
  manual: importRowManualSchema.optional(),
  splits: z.never().optional(),
});

const columnIndex = z.number().int().min(0).max(255);
export const importProfileSettingsSchema = z
  .strictObject({
    headers: z.array(z.string().max(256)).max(256),
    width: z.number().int().min(2).max(256),
    separator: z.enum(['auto', 'semi', 'comma', 'tab']),
    format: z.enum(['auto', 'DMY', 'MDY', 'YMD']),
    decimal: z.enum(['auto', ',', '.']),
    actual: z.boolean(),
    map: z.strictObject({
      date: columnIndex,
      amount: columnIndex,
      kind: columnIndex.optional(),
      name: columnIndex.optional(),
      account: columnIndex.optional(),
      category: columnIndex.optional(),
      actual: columnIndex.optional(),
      tags: columnIndex.optional(),
      comment: columnIndex.optional(),
    }),
  })
  .refine(
    ({ headers, width, map }) =>
      (!headers.length || headers.length === width) &&
      map.date !== map.amount &&
      Object.values(map).every((i) => i === undefined || i < width),
  );
export const importProfileNameSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]+$/u),
});
export const importProfileInputSchema = importProfileNameSchema.extend({
  accountId: idSchema.nullable(),
  settings: importProfileSettingsSchema,
});
export const importProfileSchema = importProfileInputSchema.extend({ id: idSchema });
export const importProfileListSchema = z.array(importProfileSchema);
export type ImportProfile = z.infer<typeof importProfileSchema>;
export type ImportProfileInput = z.infer<typeof importProfileInputSchema>;

export const importRuleKindSchema = z.enum(['INCOME', 'EXPENSE']);
export type ImportRuleKind = z.infer<typeof importRuleKindSchema>;

export const importRuleDescriptionSchema = z.string().refine(
  (value) => {
    const text = value.trim().replace(/\s+/gu, ' ');
    const normalized = text.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').trim();
    return !!normalized && text.length <= 120 && !/\p{Cc}/u.test(text);
  },
  { message: 'description' },
);

export const importRuleSchema = z.object({
  id: idSchema,
  kind: importRuleKindSchema,
  accountId: idSchema.nullable(),
  description: z.string(),
  categoryId: idSchema.nullable(),
  tags: z.array(z.string()),
  enabled: z.boolean(),
  position: z.number().int().nonnegative(),
});
export type ImportRule = z.infer<typeof importRuleSchema>;
export const importRuleListSchema = z.array(importRuleSchema);

export const importRuleInputSchema = z
  .object({
    kind: importRuleKindSchema,
    accountId: optionalNullable().optional(),
    description: importRuleDescriptionSchema,
    categoryId: optionalNullable().optional(),
    tags: tagsInputSchema.optional(),
    enabled: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const categoryId = value.categoryId || null;
    const tags = value.tags ?? [];
    if (!categoryId && !tags.length) {
      ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'action' });
    }
  });
export type ImportRuleInput = z.infer<typeof importRuleInputSchema>;

export const importRuleOrderInputSchema = z.object({
  ids: z
    .array(idSchema)
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'ids' }),
});
export type ImportRuleOrderInput = z.infer<typeof importRuleOrderInputSchema>;

export const importSelectedSchema = z
  .array(z.number().int().min(0))
  .min(1)
  .refine((indices) => new Set(indices).size === indices.length, { message: 'selected' });

export const importMatchReasonSchema = z.enum([
  'direction',
  'account',
  'open-account',
  'same-date',
  'near-date',
  'amount-equal',
  'amount-less',
  'amount-more',
  'name',
  'category',
  'comment',
  'tags',
]);
export type ImportMatchReason = z.infer<typeof importMatchReasonSchema>;

export const importPlanMatchSchema = z.object({
  id: idSchema,
  kind: z.enum(['INCOME', 'EXPENSE']),
  name: z.string(),
  due: dateSchema,
  planned: dateSchema,
  amount: moneySchema,
  paid: moneySchema,
  outstanding: moneySchema,
  accountId: idSchema.nullable(),
  categoryId: idSchema.nullable(),
  comment: z.string(),
  tags: z.array(z.string()),
  revision: z.number().int().nonnegative(),
  dateDeltaDays: z.number().int(),
  amountDelta: moneySchema,
  reasons: z.array(importMatchReasonSchema),
});
export type ImportPlanMatch = z.infer<typeof importPlanMatchSchema>;

export const importRuleMatchSchema = z.object({
  id: idSchema,
  description: z.string(),
  categoryId: idSchema.nullable(),
  tags: z.array(z.string()),
  appliedCategory: z.boolean(),
  appliedTags: z.array(z.string()),
  categorySkipped: z.enum(['protected', 'unavailable']).nullable(),
  overlapping: z.array(z.object({ id: idSchema, description: z.string() })),
});
export type ImportRuleMatch = z.infer<typeof importRuleMatchSchema>;

export const importRowResultSchema = z.object({
  categoryId: idSchema.nullable(),
  tags: z.array(z.string()),
});
export type ImportRowResult = z.infer<typeof importRowResultSchema>;

export const importPreviewRowSchema = z.object({
  classification: z.enum(['already-recorded', 'plan-match', 'new']),
  duplicate: z.boolean(),
  ambiguous: z.boolean(),
  suggestedPlanId: idSchema.nullable(),
  plans: z.array(importPlanMatchSchema),
  before: importRowResultSchema,
  result: importRowResultSchema,
  rule: importRuleMatchSchema.nullable(),
});
export type ImportPreviewRow = z.infer<typeof importPreviewRowSchema>;

export const importChoiceSchema = z.discriminatedUnion('action', [
  z.object({
    index: z.number().int().min(0),
    action: z.literal('create'),
  }),
  z.object({
    index: z.number().int().min(0),
    action: z.literal('confirm'),
    planId: idSchema,
    completion: z.enum(['partial', 'finish']),
    nextDate: dateSchema.optional(),
  }),
]);
export type ImportChoice = z.infer<typeof importChoiceSchema>;
export const importChoicesSchema = z.array(importChoiceSchema).max(300);

export const importInputSchema = z
  .object({
    rows: z.array(importRowSchema).min(1).max(300),
    confirm: z.string().optional(),
    selected: importSelectedSchema.optional(),
    choices: importChoicesSchema.optional(),
    allowNegative: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.selected?.some((index) => index >= value.rows.length)) {
      ctx.addIssue({ code: 'custom', path: ['selected'], message: 'selected' });
    }
    if (value.confirm !== undefined && value.selected === undefined) {
      ctx.addIssue({ code: 'custom', path: ['selected'], message: 'selected' });
    }
    const indices = new Set<number>();
    for (const [position, choice] of (value.choices ?? []).entries()) {
      if (choice.index >= value.rows.length) {
        ctx.addIssue({ code: 'custom', path: ['choices', position, 'index'], message: 'index' });
      }
      if (indices.has(choice.index)) {
        ctx.addIssue({ code: 'custom', path: ['choices', position, 'index'], message: 'duplicate' });
      }
      indices.add(choice.index);
      if (choice.action === 'confirm' && choice.completion === 'finish' && choice.nextDate !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['choices', position, 'nextDate'], message: 'nextDate' });
      }
    }
  });
export type ImportInput = z.infer<typeof importInputSchema>;

export const exportInputSchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
    portfolios: z.array(idSchema).min(1),
    accounts: z.array(idSchema).optional(),
    categories: z.array(idSchema).optional(),
  })
  .refine((value) => value.from <= value.to, { message: 'range', path: ['to'] });
export type ExportInput = z.infer<typeof exportInputSchema>;

export const exportRowSchema = z.object({
  valuation: z
    .object({ currency: z.string(), minor: moneySchema, micros: moneySchema, rateDate: dateSchema })
    .optional(),
  date: dateSchema,
  amount: moneySchema,
  kind: operationKindSchema,
  name: z.string(),
  actual: z.boolean(),
  portfolio: z.string(),
  account: z.string(),
  category: z.string(),
  tags: z.array(z.string()),
  comment: z.string(),
  transfer: transferKindSchema.nullable(),
  operationId: idSchema,
  group: z.string().nullable(),
  portfolioId: idSchema,
  accountId: idSchema.nullable(),
  categoryId: z.string().nullable(),
});
export type ExportRow = z.infer<typeof exportRowSchema>;

export const seriesPlanInputSchema = z.object({
  name: operationNameInputSchema,
  kind: journalKindSchema,
  amount: amountInputSchema,
  categoryId: optionalNullable().optional(),
  accountId: optionalNullable().optional(),
  comment: operationCommentInputSchema.optional(),
  tags: tagsInputSchema.optional(),
  payerId: optionalNullable().optional(),
});
export type SeriesPlanInput = z.infer<typeof seriesPlanInputSchema>;

export const seriesCreateInputSchema = seriesPlanInputSchema.extend({
  introRevision: revision.optional(),
  schedule: scheduleInputSchema,
});
export type SeriesCreateInput = z.infer<typeof seriesCreateInputSchema>;

export const seriesPreviewInputSchema = z.object({ schedule: scheduleInputSchema });
export type SeriesPreviewInput = z.infer<typeof seriesPreviewInputSchema>;

const seriesChangeBase = z.object({
  revision: z.number(),
  action: z.enum(['PAUSE', 'RESUME', 'EDIT', 'RESET', 'TRASH', 'SKIP']),
});

export const seriesChangeInputSchema = z
  .discriminatedUnion('action', [
    seriesChangeBase.extend({
      action: z.enum(['PAUSE', 'RESUME']),
      from: dateSchema,
      until: z.union([dateSchema, z.literal(''), z.null()]).optional(),
    }),
    seriesChangeBase.extend({
      action: z.enum(['EDIT', 'RESET', 'TRASH', 'SKIP']),
      scope: z.enum(['ONE', 'FUTURE', 'ALL']),
      slot: z.string().min(1).optional(),
      date: z.union([dateSchema, z.literal('')]).optional(),
      amount: amountInputSchema.optional(),
      accountId: optionalNullable().optional(),
      categoryId: optionalNullable().optional(),
      comment: operationCommentInputSchema.optional(),
      payerId: optionalNullable().optional(),
      replace: z.boolean().optional(),
    }),
  ])
  .superRefine((value, ctx) => {
    if (value.action === 'PAUSE' && value.until && value.until < value.from) {
      ctx.addIssue({ code: 'custom', path: ['until'], message: 'until' });
    }
    if ('scope' in value) {
      if (value.scope !== 'ALL' && !value.slot) {
        ctx.addIssue({ code: 'custom', path: ['slot'], message: 'slot' });
      }
      if (value.action === 'RESET' && value.scope !== 'ONE') {
        ctx.addIssue({ code: 'custom', path: ['scope'], message: 'scope' });
      }
    }
  });
export type SeriesChangeInput = z.infer<typeof seriesChangeInputSchema>;

export const calendarInputSchema = z.object({ action: z.string() });

export const moveInputSchema = z.object({
  id: idSchema,
  undo: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  scope: z.string().optional(),
  start: z.string().optional(),
  today: z.string().optional(),
  metric: z.string().optional(),
  months: z.number().optional(),
  combined: z.boolean().optional(),
  portfolios: z.array(idSchema).optional(),
  confirm: z.string().optional(),
});

export const movePreviewSchema = z.object({
  days: z.array(detailedProjectionDaySchema),
  token: z.string(),
  draws: z.array(
    z.object({
      date: dateSchema,
      blocked: z.boolean(),
      group: idSchema,
      value: moneySchema,
      fee: moneySchema,
      over: z.boolean(),
    }),
  ),
  late: z.boolean(),
  count: z.number(),
});
export type MovePreview = z.infer<typeof movePreviewSchema>;

export const undoResponseSchema = z.object({ undo: idSchema });
export const restoredResponseSchema = z.object({ restored: z.boolean() });
export const moveResponseSchema = z.union([movePreviewSchema, undoResponseSchema, restoredResponseSchema]);

const gapIssueCodeSchema = z.enum([
  'MISSING_ACCOUNT',
  'UNKNOWN_ACCOUNT',
  'ARCHIVED_ACCOUNT',
  'UNAVAILABLE_ACCOUNT',
]);
const gapKindSchema = z.enum(['ACCOUNT_SHORTFALL', 'BELOW_MINIMUM', 'PORTFOLIO_GAP']);
const gapReasonSchema = z.enum([
  'PORTFOLIO_DEFICIT',
  'BELOW_MINIMUM_UNCHANGED',
  'NEW_DEFICIT',
  'DEFICIT_PRESERVED',
  'NO_OTHER_ACCOUNT',
  'NO_FLEXIBLE_CHANGE',
  'MANDATORY_OR_DEPENDENT',
  'NO_VERIFIED_CHANGE',
  'INCOMPLETE_DATA',
  'UNRESOLVED',
]);
export type GapReason = z.infer<typeof gapReasonSchema>;

export const gapRepairPreviewInputSchema = z.object({
  operationId: idSchema.optional(),
  date: dateSchema.optional(),
  today: dateSchema,
  through: dateSchema,
  fee: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  feeRate: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  feeAccount: optionalNullable().optional(),
});
export type GapRepairPreviewInput = z.infer<typeof gapRepairPreviewInputSchema>;

export const gapRepairApplyInputSchema = gapRepairPreviewInputSchema.extend({
  token: z.string().min(1),
  optionId: z.string().min(1),
});
export type GapRepairApplyInput = z.infer<typeof gapRepairApplyInputSchema>;

const gapIssueSchema = z.object({
  code: gapIssueCodeSchema,
  operationId: idSchema,
  accountId: idSchema.nullable(),
  name: z.string(),
  date: dateSchema,
});
const gapProblemSchema = z.object({
  kind: gapKindSchema,
  operationId: idSchema.nullable(),
  accountId: idSchema.nullable(),
  date: dateSchema,
  amount: moneySchema,
  freeAfter: moneySchema,
});
const gapDeficitSchema = z.object({
  kind: z.enum(['PORTFOLIO', 'ACCOUNT', 'BELOW_MINIMUM']),
  date: dateSchema,
  operationId: idSchema.nullable(),
  accountId: idSchema.nullable(),
  amount: moneySchema,
});
const gapPlanMetricsSchema = z.object({
  freeLow: moneySchema,
  freeLowDate: dateSchema,
  remainingGap: moneySchema,
  deficits: z.array(gapDeficitSchema),
  recoveryDate: dateSchema.nullable(),
});
const gapChangeSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('TRANSFER'),
    fromAccountId: idSchema,
    toAccountId: idSchema,
    amount: moneySchema,
    fee: moneySchema,
    feeAccountId: idSchema.nullable(),
    date: dateSchema,
    position: z.string(),
  }),
  z.object({
    type: z.literal('MOVE'),
    operationId: idSchema,
    operationIds: z.array(idSchema),
    from: dateSchema,
    to: dateSchema,
    scope: z.enum(['SINGLE', 'GROUP']),
  }),
  z.object({
    type: z.literal('REDUCE'),
    operationId: idSchema,
    previousAmount: moneySchema,
    amount: moneySchema,
    date: dateSchema,
  }),
  z.object({
    type: z.literal('REORDER'),
    operationId: idSchema,
    otherId: idSchema,
    date: dateSchema,
    position: z.string(),
    otherPosition: z.string(),
  }),
]);
export type GapChange = z.infer<typeof gapChangeSchema>;
const gapAccountComparisonSchema = z.object({
  accountId: idSchema,
  low: moneySchema,
  baselineLow: moneySchema,
  delta: moneySchema,
});
const gapComparisonSchema = z.object({
  freeLow: moneySchema,
  freeLowDate: dateSchema,
  freeLowDelta: moneySchema,
  accountLows: z.array(gapAccountComparisonSchema),
  newDeficits: z.array(gapDeficitSchema),
  remainingGap: moneySchema,
  deficitDelta: moneySchema,
  recoveryDate: dateSchema.nullable(),
  baselineRecoveryDate: dateSchema.nullable(),
});
const gapOptionSchema = z.object({
  id: z.string(),
  type: z.enum(['TRANSFER', 'MOVE', 'REDUCE', 'REORDER']),
  change: gapChangeSchema,
  resolvesProblem: z.boolean(),
  recommended: z.boolean(),
  reasons: z.array(gapReasonSchema),
  comparison: gapComparisonSchema,
});
export const gapRepairResultSchema = z.object({
  problem: gapProblemSchema.nullable(),
  incomplete: z.boolean(),
  issues: z.array(gapIssueSchema),
  baseline: gapPlanMetricsSchema,
  options: z.array(gapOptionSchema),
  explanation: gapReasonSchema.nullable(),
  token: z.string(),
});
export type GapRepairResult = z.infer<typeof gapRepairResultSchema>;
export type GapRepairOption = z.infer<typeof gapOptionSchema>;
export type GapRepairChange = z.infer<typeof gapChangeSchema>;
export const gapRepairApplyResponseSchema = z.object({
  applied: z.literal(true),
  optionId: z.string(),
  groupId: idSchema.nullable(),
});
export type GapRepairApplyResponse = z.infer<typeof gapRepairApplyResponseSchema>;

export const creditAlertSchema = z.enum([
  'PAYMENT',
  'GRACE',
  'SHORT',
  'CAP',
  'LIMIT',
  'BLOCK',
  'CHANGE',
  'OVERDUE',
]);

export const historyValueSchema = z.union([z.string(), z.number(), z.array(z.string()), z.boolean(), z.null()]);
export type HistoryValue = z.infer<typeof historyValueSchema>;

export const occurrenceListSchema = z.array(occurrenceSchema);
export const detailedProjectionDayListSchema = z.array(detailedProjectionDaySchema);
export const exportRowListSchema = z.array(exportRowSchema);
export const healthStatusSchema = z.object({
  status: z.string(),
  database: z.string(),
  version: z.string().optional(),
});

export const historyRowSchema = z.object({
  id: idSchema,
  kind: operationKindSchema,
  group: z.string().nullable(),
  transfer: transferKindSchema.nullable(),
  sourceId: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  author: z.string(),
  payerId: idSchema.nullable().optional(),
  payer: z.string().nullable().optional(),
  name: z.string(),
  comment: z.string(),
  planned: dateSchema,
  due: dateSchema,
  amount: moneySchema,
  accountId: idSchema.nullable(),
  closed: z.boolean(),
  cancelled: z.boolean(),
  purgeAt: isoDateTimeSchema.nullable(),
  trashId: z.string().nullable(),
  payments: z.array(
    z.object({
      accountId: idSchema,
      date: dateSchema,
      amount: moneySchema,
      createdAt: isoDateTimeSchema,
      author: z.string(),
    }),
  ),
  changes: z.array(
    z.object({
      author: z.string(),
      createdAt: isoDateTimeSchema,
      previous: z.record(z.string(), historyValueSchema),
      current: z.record(z.string(), historyValueSchema),
    }),
  ),
});
export type HistoryRow = z.infer<typeof historyRowSchema>;
export const historyRowListSchema = z.array(historyRowSchema);

export const analyticsStatsSchema = z.object({
  income: moneySchema,
  expense: moneySchema,
  cost: moneySchema,
  service: moneySchema,
  flow: moneySchema,
  adjustments: moneySchema,
  rate: moneySchema.nullable(),
  load: moneySchema.nullable(),
  average: moneySchema.nullable(),
  runway: moneySchema.nullable(),
});

export const analyticsAssetSchema = z.object({
  id: idSchema,
  name: z.string(),
  base: accountBaseSchema,
  balance: moneySchema,
  limit: moneySchema,
});

export const analyticsPointSchema = z.object({
  date: dateSchema,
  free: moneySchema,
  net: moneySchema,
  debt: moneySchema,
  savings: moneySchema,
});

export const analyticsLineSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: operationKindSchema,
  transfer: transferKindSchema.nullable(),
  accountId: idSchema.nullable(),
  initial: z.object({ amount: moneySchema, date: dateSchema }).nullable(),
  due: dateSchema,
  remaining: moneySchema,
  plan: moneySchema,
  fact: moneySchema,
  payments: z.array(z.object({ date: dateSchema, accountId: idSchema, amount: moneySchema })),
  diff: moneySchema,
  percent: moneySchema.nullable(),
  categories: z.array(z.object({ categoryId: z.string().nullable(), amount: moneySchema })),
  tags: z.array(z.string()),
  cancelled: z.boolean(),
  overdue: z.boolean(),
});

export const analyticsReportSchema = z.object({
  stats: analyticsStatsSchema,
  assets: z.array(analyticsAssetSchema),
  timeline: z.array(analyticsPointSchema),
  lines: z.array(analyticsLineSchema),
});
export type AnalyticsReport = z.infer<typeof analyticsReportSchema>;
export type AnalyticsStats = z.infer<typeof analyticsStatsSchema>;
export type AnalyticsAsset = z.infer<typeof analyticsAssetSchema>;
export type AnalyticsPoint = z.infer<typeof analyticsPointSchema>;
export type AnalyticsLine = z.infer<typeof analyticsLineSchema>;

export const healthSchema = z.object({
  status: z.literal('ok'),
  database: z.literal('ok'),
  version: z.string(),
});
export const healthUnavailableSchema = z.object({
  status: z.literal('unavailable'),
  database: z.literal('error'),
  version: z.string(),
});

const repeatedReferenceSchema = z.union([
  optionalReferenceSchema,
  z.array(z.union([idSchema, z.literal(''), z.null()])),
]);

export const forecastQuerySchema = z.object({
  start: dateSchema,
  today: dateSchema,
  months: z
    .string()
    .regex(/^(?:[1-9]|[12]\d|3[0-6])$/)
    .optional(),
  portfolio: repeatedReferenceSchema,
  metric: z.string().optional(),
});

export const spendingQuerySchema = z.object({
  today: dateSchema,
  through: dateSchema,
  before: optionalReferenceSchema,
  portfolio: repeatedReferenceSchema,
});

export const analyticsQuerySchema = z.object({
  from: dateSchema,
  to: dateSchema,
  today: dateSchema,
  portfolio: repeatedReferenceSchema,
});

export const spendingResponseSchema = z.object({
  own: moneySchema,
  low: moneySchema,
  lowDate: dateSchema,
  minimum: moneySchema,
});

export const portfolioSpendingResponseSchema = spendingResponseSchema.extend({
  withCredit: moneySchema.nullable(),
});
export type SpendingResult = z.infer<typeof spendingResponseSchema>;
export type PortfolioSpendingResult = z.infer<typeof portfolioSpendingResponseSchema>;

export const workspaceQuerySchema = z.object({
  date: dateSchema.optional(),
  today: dateSchema.optional(),
});

export const telemetry = { transferKindSchema, memberRoleSchema };

export type CategoryInput = z.infer<typeof categoryInputSchema>;
export type PortfolioSettingsInput = z.infer<typeof portfolioSettingsInputSchema>;
export type SelectionInput = z.infer<typeof selectionInputSchema>;
export type LifecycleInput = z.infer<typeof lifecycleInputSchema>;
export type InvitationInput = z.infer<typeof invitationInputSchema>;
export type AcceptInput = z.infer<typeof acceptInputSchema>;
export type MemberActionInput = z.infer<typeof memberActionInputSchema>;
export type MemberInput = MemberActionInput & { password?: string; code?: string };
export type ArchiveLifecycleInput = LifecycleInput & { password?: string; code?: string };
export type TypeFlagsInput = z.infer<typeof typeFlagsInputSchema>;
export type AccountInput = z.infer<typeof accountInputSchema>;
export type TypeInput = z.infer<typeof typeInputSchema>;
export type ReconcileInput = z.infer<typeof reconcileInputSchema>;
export type ArchivePlanDecision = z.infer<typeof archivePlanDecisionSchema>;
export type ArchiveAccountInput = z.infer<typeof archiveAccountInputSchema>;
export type CreateOperationInput = z.infer<typeof createOperationInputSchema>;
export type OrderInput = z.infer<typeof orderInputSchema>;
export type RemainderInput = z.infer<typeof remainderSchema>;
export type ConfirmOperationInput = z.infer<typeof confirmOperationInputSchema>;
export type RefundInput = z.infer<typeof refundInputSchema>;
export type TransferInput = z.infer<typeof transferInputSchema>;
export type TransferConfirmInput = z.infer<typeof transferConfirmInputSchema>;
export type TemplateInput = z.infer<typeof templateInputSchema>;
export type BatchInput = z.infer<typeof batchInputSchema>;
export type HistoryLifecycleInput = z.infer<typeof historyLifecycleInputSchema>;
export type CalendarInput = z.infer<typeof calendarInputSchema>;
export type MoveInput = z.infer<typeof moveInputSchema>;
