import { z } from 'zod';
import { idSchema, dateSchema, clockSchema, moneySchema, unsignedMoneySchema } from './primitives.js';
import { creditAlertValues } from './credit.js';
export const financialCategories = {
  incomeExpected: 'plan',
  incomeLate: 'plan',
  amountChanged: 'plan',
  dueChanged: 'plan',
  planCancelled: 'plan',
  seriesEnding: 'plan',
  weekendShift: 'plan',
  cashGapRecovered: 'forecast',
  paymentShortfall: 'forecast',
  lowBalance: 'forecast',
  negativeBalance: 'forecast',
  lowFree: 'forecast',
  creditUsage: 'credit',
  creditMinimumChanged: 'credit',
  creditStatement: 'credit',
  creditInterest: 'credit',
  creditPayoffSoon: 'credit',
  creditPaid: 'credit',
  budgetStart: 'budget',
  budgetEnd: 'budget',
  budgetThreshold: 'budget',
  budgetExceeded: 'budget',
  envelopeLow: 'budget',
  envelopeEmpty: 'budget',
  goalMilestone: 'goals',
  goalReached: 'goals',
  goalDue: 'goals',
  goalOverdue: 'goals',
  goalContribution: 'goals',
  goalContributionMissed: 'goals',
} as const;
export const financialTitles = {
  incomeExpected: 'Ожидается доход',
  incomeLate: 'Поступление не подтверждено',
  amountChanged: 'Изменилась сумма',
  dueChanged: 'Изменился срок',
  planCancelled: 'План отменён',
  seriesEnding: 'Серия завершается',
  weekendShift: 'Перенос из-за выходного',
  cashGapRecovered: 'Кассовый разрыв устранён',
  paymentShortfall: 'Не хватает на платёж',
  lowBalance: 'Низкий остаток счёта',
  negativeBalance: 'Отрицательный остаток счёта',
  lowFree: 'Мало свободных денег',
  creditUsage: 'Использован лимит кредита',
  creditMinimumChanged: 'Изменился минимальный платёж',
  creditStatement: 'Новая выписка',
  creditInterest: 'Начислены проценты',
  creditPayoffSoon: 'Скоро погашение кредита',
  creditPaid: 'Кредит погашен',
  budgetStart: 'Начало периода бюджета',
  budgetEnd: 'Конец периода бюджета',
  budgetThreshold: 'Достигнут порог бюджета',
  budgetExceeded: 'Бюджет превышен',
  envelopeLow: 'В конверте мало денег',
  envelopeEmpty: 'Конверт исчерпан',
  goalMilestone: 'Достигнут этап накопления',
  goalReached: 'Цель достигнута',
  goalDue: 'Приближается срок цели',
  goalOverdue: 'Срок цели пропущен',
  goalContribution: 'Плановое пополнение цели',
  goalContributionMissed: 'Пополнение цели пропущено',
} as const;
export const financialEventSchema = z.enum(
  Object.keys(financialCategories) as (keyof typeof financialCategories)[],
);
const currency = z.string().regex(/^[A-Z]{3}$/);
const percent = z.int().min(1).max(100);
const thresholds = z.array(percent).min(1).max(20);
const amount = unsignedMoneySchema.max(18);
export const financialFields = {
  currency: currency.nullish(),
  excludedAccountIds: z.array(idSchema).max(100).nullish(),
  categoryIds: z.array(idSchema).max(100).nullish(),
  minAmount: amount.nullish(),
  maxAmount: amount.nullish(),
  minDifference: amount.nullish(),
  threshold: amount.nullish(),
  usagePercent: percent.nullish(),
  delayDays: z.int().min(0).max(30).nullish(),
  excludeOwn: z.boolean().nullish(),
  reminders: z
    .array(z.strictObject({ daysBefore: z.int().min(0).max(14), time: clockSchema }))
    .max(20)
    .nullish(),
  repeatDays: z.int().min(0).max(30).nullish(),
  creditReasons: z.partialRecord(z.enum(creditAlertValues), z.boolean()).nullish(),
  budgetThresholds: thresholds.nullish(),
  goalMilestones: thresholds.nullish(),
};
export const financialSignalSchema = z.strictObject({
  currency,
  balance: moneySchema.optional(),
  previousAmount: moneySchema.optional(),
  previousDate: dateSchema.optional(),
  seriesId: idSchema.optional(),
  threshold: percent.optional(),
  overspent: unsignedMoneySchema.optional(),
  target: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('goal'), goalId: idSchema, action: z.enum(['open', 'contribute']) }),
      z.strictObject({
        kind: z.literal('budget'),
        categoryId: idSchema,
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      }),
    ])
    .optional(),
});
