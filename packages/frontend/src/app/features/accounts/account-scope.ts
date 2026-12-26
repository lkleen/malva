import { computed, inject, signal } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import { FinanceStore } from '../../core/finance/finance.store';
import { SelectionStore } from '../../core/finance/selection.store';
import { accountLabel } from '../../core/utils/account-label';
import type { PanelScope } from '../panels/panel-scope';

/** The accounts view's transactions and history are about the chosen account, else about all. */
export function accountScope(): PanelScope {
  const finance: FinanceStore = inject(FinanceStore);
  const selection: SelectionStore = inject(SelectionStore);
  return {
    excludedAccountIds: computed<ReadonlySet<number>>(() => {
      const chosen: AccountRow | null = selection.account();
      if (chosen === null) return new Set<number>();
      return new Set<number>(
        finance
          .accounts()
          .map((account: AccountRow): number => account.id)
          .filter((id: number): boolean => id !== chosen.id),
      );
    }),
    category: signal<number | 'none' | null>(null),
    label: computed<string | null>(() => {
      const chosen: AccountRow | null = selection.account();
      return chosen === null ? null : accountLabel(chosen);
    }),
  };
}
