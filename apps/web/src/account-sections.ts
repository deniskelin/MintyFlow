import type { Account, Portfolio } from '@mintyflow/contracts';
import { sections } from './card-menu';
import { productLabels } from './account-labels';
import type { AccountSettingsSection } from './routing/screen-route';

export type AccountRoute = {
  id: string;
  settings: boolean;
  section?: string;
};

export function accountSettingsAvailable(account: Account, item: Portfolio): boolean {
  const selected = item.types.find((type) => type.id === account.typeId);
  return item.role !== 'VIEWER' && !item.archived && !!selected;
}

export function accountSectionAvailable(
  account: Account,
  item: Portfolio,
  section: string,
): section is AccountSettingsSection {
  if (!accountSettingsAvailable(account, item)) return false;
  if (account.archivedOn) return section === 'archive';
  if (account.fx && (section === 'product' || section === 'balance')) return false;
  switch (section) {
    case 'main':
    case 'rules':
    case 'forecast':
    case 'balance':
    case 'archive':
      return true;
    case 'product':
      return !!productLabels[account.base];
    case 'loan':
      return account.base === 'LOAN' || account.base === 'RECEIVABLE';
    case 'statement':
      return item.credits.some((report) => report.id === account.id);
    default:
      return account.base === 'CREDIT' && Object.hasOwn(sections, section);
  }
}
