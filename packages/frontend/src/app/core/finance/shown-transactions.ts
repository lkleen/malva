import { Injectable, type Signal, computed, inject, signal } from '@angular/core';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { type DateRange, isInRange } from '../utils/date-range';
import { FilterStore } from './filter.store';
import { FinanceStore } from './finance.store';

/**
 * The transactions the status footer counts: those of the shared period, unless the open page
 * narrows them down further and says so with {@link use}.
 */
@Injectable({ providedIn: 'root' })
export class ShownTransactions {
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);
  private readonly source = signal<Signal<readonly TransactionRow[]> | null>(null);

  private readonly ofPeriod = computed<readonly TransactionRow[]>(() => {
    const range: DateRange | null = this.filter.range();
    const transactions: readonly TransactionRow[] = this.finance.transactions();
    if (range === null) return transactions;
    return transactions.filter((row: TransactionRow): boolean =>
      isInRange(row.booking_date, range),
    );
  });

  readonly rows: Signal<readonly TransactionRow[]> = computed((): readonly TransactionRow[] =>
    (this.source() ?? this.ofPeriod)(),
  );

  /** Counts `rows` until the returned function is called (when the page closes). */
  use(rows: Signal<readonly TransactionRow[]>): () => void {
    this.source.set(rows);
    return (): void => {
      // The next page may have taken over already.
      if (this.source() === rows) this.source.set(null);
    };
  }
}
