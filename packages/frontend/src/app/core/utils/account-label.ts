import type { AccountRow } from '@malva/shared/contracts/accounts';

/**
 * The name an account is shown under: its own label (`label`), else the holder (`holder_name`) —
 * `holder_name` is the account holder, the same on every account, so it is only a fallback.
 */
export function accountLabel(account: Pick<AccountRow, 'label' | 'holder_name'>): string {
  return account.label ?? account.holder_name;
}
