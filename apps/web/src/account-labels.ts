import type { Account } from '@mintyflow/contracts';

export const productLabels: Partial<Record<Account['base'], string>> = {
  DEBIT: 'Обслуживание карты',
  SAVINGS: 'Ставка и начисление процентов',
  DEPOSIT: 'Срок и проценты по вкладу',
  BROKERAGE: 'Оценка активов',
};
