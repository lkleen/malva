import type { AccountType } from '@malva/shared/contracts/accounts';
import type { TranslationKey } from '../../core/models/translation.model';

/**
 * The label of each account type; a `Record` so a new `AccountType` cannot be forgotten here.
 * Shared by the Accounts view and the account-link list (wizard, settings).
 */
export const ACCOUNT_TYPE_LABEL_KEYS: Record<AccountType, TranslationKey> = {
  checking: 'accounts.type.checking',
  savings: 'accounts.type.savings',
  credit_card: 'accounts.type.credit_card',
  securities: 'accounts.type.securities',
  loan: 'accounts.type.loan',
  other: 'accounts.type.other',
};
