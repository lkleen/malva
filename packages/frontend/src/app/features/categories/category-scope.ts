import { computed, inject, signal } from '@angular/core';
import { FinanceStore } from '../../core/finance/finance.store';
import { SelectionStore } from '../../core/finance/selection.store';
import type { PanelScope } from '../panels/panel-scope';

/** The categories view's transactions are those of the chosen category, in all accounts. */
export function categoryScope(): PanelScope {
  const finance: FinanceStore = inject(FinanceStore);
  const selection: SelectionStore = inject(SelectionStore);
  return {
    excludedAccountIds: signal<ReadonlySet<number>>(new Set<number>()),
    category: selection.categoryId,
    label: computed<string | null>(() => {
      const id: number | null = selection.categoryId();
      return id === null ? null : (finance.categoryPathsById().get(id) ?? null);
    }),
  };
}
