import { Injectable, computed, inject, signal } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { FinanceStore } from './finance.store';

/**
 * What the user is looking at, shared by the panels of all views. Ids, not rows: a reload replaces
 * the rows. A record that is gone after a reload is simply no longer selected.
 */
@Injectable({ providedIn: 'root' })
export class SelectionStore {
  private readonly finance = inject(FinanceStore);

  /** The account shown in detail in the accounts view. */
  readonly accountId = signal<number | null>(null);
  /** The bank connection shown in detail; the one of the account unless chosen itself. */
  readonly connectionId = signal<number | null>(null);
  /** The category being edited in the categories view. */
  readonly categoryId = signal<number | null>(null);
  /** The transaction shown in detail. */
  readonly transactionId = signal<number | null>(null);
  /** The ticked transactions; the table that shows them drops those that do not pass its filters. */
  readonly tickedIds = signal<ReadonlySet<string | number>>(new Set());

  readonly account = computed<AccountRow | null>(() => {
    const id: number | null = this.accountId();
    return id === null ? null : (this.finance.accountsById().get(id) ?? null);
  });

  readonly category = computed<CategoryRow | null>(() => {
    const id: number | null = this.categoryId();
    return id === null ? null : (this.finance.categoriesById().get(id) ?? null);
  });

  /** A copy, so that everything derived from it notices an edit, which changes the row in place. */
  readonly transaction = computed<TransactionRow | null>(() => {
    this.finance.revision();
    const id: number | null = this.transactionId();
    if (id === null) return null;
    const row: TransactionRow | undefined = this.finance
      .transactions()
      .find((candidate: TransactionRow): boolean => candidate.id === id);
    return row === undefined ? null : { ...row };
  });

  /** Copies, like {@link transaction}. */
  readonly tickedTransactions = computed<readonly TransactionRow[]>(() => {
    this.finance.revision();
    const ids: ReadonlySet<string | number> = this.tickedIds();
    if (ids.size === 0) return [];
    return this.finance
      .transactions()
      .filter((row: TransactionRow): boolean => ids.has(row.id))
      .map((row: TransactionRow): TransactionRow => ({ ...row }));
  });

  clearTicks(): void {
    this.tickedIds.set(new Set());
  }
}
