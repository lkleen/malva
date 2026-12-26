import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { FilterStore } from '../../../core/finance/filter.store';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { recentTransactions } from '../../overview/overview-aggregations';
import { PANEL_SCOPE } from '../panel-scope';

/** Enough to look something up; the transactions view has them all. */
export const RECENT_COUNT = 50;

/**
 * The latest transactions of the period, of the accounts in the view's `PANEL_SCOPE`. A click opens
 * the transactions view with that transaction in its panel.
 */
@Component({
  selector: 'app-recent-panel',
  templateUrl: './recent-panel.component.html',
  styleUrl: './recent-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, RouterLink],
})
export class RecentPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly scope = inject(PANEL_SCOPE);
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);
  private readonly selection = inject(SelectionStore);

  /** Until then "no transactions" would be wrong. */
  protected readonly ready = computed<boolean>(
    () => !this.finance.loading() && this.filter.periodReady(),
  );

  protected readonly rows = computed<readonly TransactionRow[]>(() => {
    const excluded: ReadonlySet<number> = this.scope.excludedAccountIds();
    return recentTransactions(
      this.finance
        .transactions()
        .filter((row: TransactionRow): boolean => !excluded.has(row.account_id)),
      { range: this.filter.range(), count: RECENT_COUNT },
    );
  });

  protected name(row: TransactionRow): string {
    const name: string = (row.counterparty_name ?? '').trim();
    if (name !== '') return name;
    const purpose: string = (row.purpose ?? '').trim();
    return purpose !== '' ? purpose : '—';
  }

  protected select(row: TransactionRow): void {
    this.selection.transactionId.set(row.id);
  }

  /** The transactions view then shows the accounts this list is about. */
  protected showAll(): void {
    const excluded: ReadonlySet<number> = this.scope.excludedAccountIds();
    if (excluded.size > 0) this.filter.excludedAccountIds.set(excluded);
  }
}
