import { CdkPortalOutlet } from '@angular/cdk/portal';
import {
  ChangeDetectionStrategy,
  Component,
  Signal,
  computed,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter as filterEvents, map } from 'rxjs';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { LocaleService } from '../../core/services/locale.service';
import { TranslationService } from '../../core/services/translation.service';
import { DataTableToolbarOutlet } from '../../shared/components/data-table/data-table-toolbar-outlet';
import { DensityPickerComponent } from '../../shared/components/density-picker/density-picker.component';
import { PeriodPickerComponent } from '../../shared/components/period-picker/period-picker.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { TabNavComponent } from '../../shared/components/tab-nav/tab-nav.component';
import { AccountFilterComponent } from './account-filter/account-filter.component';
import { CategoryDialogs } from '../categories/category-dialogs';
import { TransactionDialogs } from './transaction-dialogs';
import { TransactionsExport } from './export/transactions-export';
import { TRANSACTIONS_TABS, TransactionsTab } from './transactions-tabs';
import { TransactionsStore } from './transactions.store';
import { TraceIdComponent } from '../../shared/components/trace-id/trace-id.component';

/**
 * The transactions page shell: the toolbar (period, search, accounts, export, density and the
 * routed tab's tree controls, via {@link DataTableToolbarOutlet}) over the tabs (child routes). The
 * tabs share the {@link TransactionsStore} provided here, so switching tabs never refetches.
 */
@Component({
  selector: 'app-transactions',
  templateUrl: './transactions.component.html',
  styleUrl: './transactions.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    TransactionsStore,
    TransactionDialogs,
    TransactionsExport,
    CategoryDialogs,
    DataTableToolbarOutlet,
  ],
  imports: [
    CdkPortalOutlet,
    RouterOutlet,
    TabNavComponent,
    AccountFilterComponent,
    PeriodPickerComponent,
    DensityPickerComponent,
    TraceIdComponent,
    ViewToolbarComponent,
  ],
})
export class TransactionsComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly store = inject(TransactionsStore);
  protected readonly finance = inject(FinanceStore);
  protected readonly filter = inject(FilterStore);
  protected readonly exporter = inject(TransactionsExport);
  protected readonly tabs: readonly TransactionsTab[] = TRANSACTIONS_TABS;
  private readonly router: Router = inject(Router);
  private readonly toolbarOutlet = viewChild.required(CdkPortalOutlet);

  private readonly url: Signal<string> = toSignal(
    this.router.events.pipe(
      filterEvents((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event: NavigationEnd): string => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  /** The routed tab; the first (default) tab until the first navigation has finished. */
  protected readonly activeTab: Signal<TransactionsTab> = computed((): TransactionsTab => {
    const segments: string[] = this.url().split(/[?#]/)[0].split('/');
    const active: TransactionsTab | undefined = this.tabs.find((tab: TransactionsTab): boolean =>
      segments.includes(tab.path),
    );
    const fallback: TransactionsTab | undefined = this.tabs[0];
    if (!fallback) throw new Error('TRANSACTIONS_TABS must contain at least one tab');
    return active ?? fallback;
  });

  constructor() {
    const tableToolbar: DataTableToolbarOutlet = inject(DataTableToolbarOutlet);
    effect((): void => tableToolbar.outlet.set(this.toolbarOutlet()));
  }

  protected onSearchInput(event: Event): void {
    const target: EventTarget | null = event.target;
    if (!(target instanceof HTMLInputElement)) throw new Error('expected an input event');
    this.filter.searchInput.set(target.value);
  }
}
