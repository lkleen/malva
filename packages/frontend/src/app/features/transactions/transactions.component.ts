import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { TranslationService } from '../../core/services/translation.service';
import { DensityPickerComponent } from '../../shared/components/density-picker/density-picker.component';
import { PeriodPickerComponent } from '../../shared/components/period-picker/period-picker.component';
import { TraceIdComponent } from '../../shared/components/trace-id/trace-id.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { DockingHostComponent } from '../../shared/docking/docking-host/docking-host.component';
import { provideDocking } from '../../shared/docking/docking.controller';
import { PanelsMenuComponent } from '../../shared/docking/panels-menu/panels-menu.component';
import { CategoryDialogs } from '../categories/category-dialogs';
import { TransactionEditor } from '../panels/transaction-panel/transaction-editor';
import { CategoryExportSource } from './export/category-export-source';
import { TransactionsExport } from './export/transactions-export';
import { TransactionMenu } from './transaction-menu';
import { TRANSACTIONS_LAYOUT } from './transactions.layout';
import { TransactionsStore } from './transactions.store';

/**
 * The transactions view: the table in the middle, with accounts, categories, the edited transaction
 * and the history docked around it. The toolbar has the period, the search, the filters set in
 * panels that may be closed, and the export.
 */
@Component({
  selector: 'app-transactions',
  templateUrl: './transactions.component.html',
  styleUrl: './transactions.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    provideDocking(TRANSACTIONS_LAYOUT),
    TransactionsStore,
    TransactionEditor,
    TransactionMenu,
    TransactionsExport,
    CategoryExportSource,
    CategoryDialogs,
  ],
  imports: [
    DensityPickerComponent,
    DockingHostComponent,
    PanelsMenuComponent,
    PeriodPickerComponent,
    TraceIdComponent,
    ViewToolbarComponent,
  ],
})
export class TransactionsComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly store = inject(TransactionsStore);
  protected readonly finance = inject(FinanceStore);
  protected readonly filter = inject(FilterStore);
  protected readonly exporter = inject(TransactionsExport);

  protected readonly accountsFiltered = computed<boolean>(
    () => this.filter.excludedAccountIds().size > 0,
  );

  protected onSearchInput(event: Event): void {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement)) throw new Error('expected an input event');
    this.filter.searchInput.set(target.value);
  }

  protected showAllAccounts(): void {
    this.filter.excludedAccountIds.set(new Set<number>());
  }
}
