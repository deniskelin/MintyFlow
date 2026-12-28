export const currencyRu = {
  name: 'Название операции',
  viaAccount:
    'Чтобы записать валютную операцию или обмен, откройте валютный счёт и выберите действие на вкладке «Обзор».',
  currency: 'Валюта счёта',
  rate: 'Курс на дату открытия, ₽ за единицу',
  shared: 'Оставьте поле пустым, чтобы использовать курс портфеля на дату открытия.',
  plans: 'План в валюте счёта',
  execute: 'Исполнить сегодня',
  rateNow: 'Новый курс, ₽ за единицу',
  assumption:
    'Прогноз сохраняет последний известный курс. Изменение курса и округление всего остатка учитываются как корректировка капитала, без дохода или расхода. Разница между сторонами перевода зависит от условий обмена и округления до копейки.',
  limits:
    'Курс общий для всех счетов этой валюты в портфеле. Записывайте факты по порядку дат. Импорт и отмена валютных фактов недоступны.',
  date: 'Дата записи',
  amount: 'Сумма на этом счёте',
  other: 'Другой счёт',
  otherAmount: 'Сумма на другом счёте',
  action: 'Действие',
  record: 'Записать',
  history: 'История оценки',
  invalid: 'Укажите положительный курс с точностью до шести знаков.',
  kinds: {
    OPEN: 'Открытие',
    RATE: 'Изменить курс',
    INCOME: 'Доход',
    EXPENSE: 'Расход',
    PLAN_EXPENSE: 'Запланировать расход',
    PLAN_INCOME: 'Запланировать доход',
    TRANSFER_IN: 'Перевести сюда',
    TRANSFER_OUT: 'Перевести отсюда',
  },
};
export function rateInput(value: string) {
  const match = /^(\d{1,6})(?:[,.](\d{1,6}))?$/.exec(value.trim());
  if (!match) throw new Error(currencyRu.invalid);
  const micros = BigInt(match[1] + (match[2] ?? '').padEnd(6, '0'));
  if (!micros) throw new Error(currencyRu.invalid);
  return String(micros);
}
export function displayRate(value: string) {
  const digits = value.padStart(7, '0');
  return (digits.slice(0, -6) + ',' + digits.slice(-6)).replace(/0+$/, '').replace(/,$/, '');
}
