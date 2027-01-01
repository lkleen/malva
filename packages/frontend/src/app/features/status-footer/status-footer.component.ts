import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { Me } from '@malva/shared/contracts/user';
import { EMPTY, type Observable, Subject, catchError, filter, switchMap } from 'rxjs';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { ShownTransactions } from '../../core/finance/shown-transactions';
import type { TranslationKey } from '../../core/models/translation.model';
import { LocaleService } from '../../core/services/locale.service';
import { MeService } from '../../core/services/me.service';
import { TranslationService } from '../../core/services/translation.service';
import { landingOf } from '../../core/utils/access';
import {
  bankStatus,
  isUrgent,
  type BankStatus,
  type ConnectionStatus,
} from '../bank-connections/bank-status';
import { BankConnectionsService } from '../bank-connections/bank-connections.service';
import { BankSyncs } from '../bank-connections/bank-syncs.service';
import { BANK_CONNECTIONS_PATH, connectionLink } from '../bank-connections/connection-link';
import { periodIncomeAndExpenses, type PeriodSummary } from '../overview/overview-aggregations';

/** The pages that load the connections themselves. */
const ASKING_PAGES: RegExp = new RegExp(`/(accounts|${BANK_CONNECTIONS_PATH})(\\?|$)`);

/**
 * The status line below every page: how many transactions are shown, their income and expenses, and
 * whether the bank connections need the user, as a link to the one that does. Hidden until the
 * database is set up and for who has no role.
 */
@Component({
  selector: 'app-status-footer',
  templateUrl: './status-footer.component.html',
  styleUrl: './status-footer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, RouterLink],
})
export class StatusFooterComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly me = inject(MeService);
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);
  private readonly shown = inject(ShownTransactions);
  private readonly bankConnections = inject(BankConnectionsService);
  private readonly router = inject(Router);
  private readonly syncs = inject(BankSyncs);

  protected readonly connectionsPath: string = BANK_CONNECTIONS_PATH;
  protected readonly connectionLink: typeof connectionLink = connectionLink;
  protected readonly isUrgent: typeof isUrgent = isUrgent;

  /** Signed in with a role, on a set-up database: nobody else may ask for data. */
  protected readonly configured = computed<boolean>(() => {
    const me: Me | null = this.me.me();
    return me !== null && landingOf(me) === 'app';
  });

  /** `null` until a page has loaded the data and the period is known. */
  protected readonly totals = computed<(PeriodSummary & { readonly count: number }) | null>(() => {
    if (this.finance.loading() || this.finance.error() !== null) return null;
    if (!this.filter.periodReady()) return null;
    return {
      count: this.shown.rows().length,
      ...periodIncomeAndExpenses(this.shown.rows(), {
        assignment: this.finance.categoryAssignment(),
        categoriesById: this.finance.categoriesById(),
        range: null,
      }),
    };
  });

  /** Income and expenses leave categories out, which is worth saying only when there are any. */
  protected readonly skipsCategories = computed<boolean>(() =>
    this.finance.categories().some((category: CategoryRow): boolean => category.skip_in_reports),
  );

  private readonly refreshFailed = signal<boolean>(false);
  /** `null` until the connections are known. */
  protected readonly bank = computed<BankStatus | null>(() => {
    if (this.refreshFailed()) return { kind: 'unknown', bank: null };
    const connections: readonly BankConnection[] | null = this.bankConnections.connections();
    return connections === null
      ? null
      : bankStatus(connections, (connection: BankConnection): ConnectionStatus =>
          this.syncs.statusOf(connection),
        );
  });

  protected readonly bankText = computed<string>(() => {
    const status: BankStatus | null = this.bank();
    if (status === null) return '';
    const key: TranslationKey = `statusFooter.bank.${status.kind}`;
    return status.bank === null
      ? this.i18n.t(key)
      : this.i18n.t(key, { bank: status.bank.bank_name });
  });

  constructor() {
    const refresh = new Subject<void>();
    refresh
      .pipe(
        switchMap((): Observable<readonly BankConnection[]> =>
          this.bankConnections.refresh().pipe(
            // Shown as "not available"; the next page asks again.
            catchError((): Observable<never> => {
              this.refreshFailed.set(true);
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((): void => this.refreshFailed.set(false));

    // An automatic sync runs on the server, so its outcome is asked for whenever a page opens. The
    // accounts and bank connections pages ask themselves. Demo data has no bank connections.
    const wanted = (): boolean =>
      this.configured() && !this.me.isDemo() && !ASKING_PAGES.test(this.router.url);
    this.router.events
      .pipe(
        filter((event: unknown): boolean => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((): void => {
        if (wanted()) refresh.next();
      });
    // The user is usually known only after the first navigation.
    effect((): void => {
      if (this.configured()) untracked((): void => (wanted() ? refresh.next() : undefined));
    });
  }
}
