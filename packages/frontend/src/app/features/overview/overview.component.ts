import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { LocaleService } from '../../core/services/locale.service';
import { TranslationService } from '../../core/services/translation.service';
import { accountLabel } from '../../core/utils/account-label';
import { assignCategories, type CategoryAssignment } from '../../core/utils/category-matching';
import { categoryPaths } from '../../core/utils/category-path';
import {
  currentMonthRange,
  periodIncomeAndExpenses,
  recentTransactions,
  topExpenseCategories,
  totalBalancesByCurrency,
  type CurrencyBalance,
  type ExpenseEntry,
  type PeriodSummary,
} from './overview-aggregations';
import { TraceIdComponent } from '../../shared/components/trace-id/trace-id.component';
import { type RequestFailure, requestFailureOf } from '../../core/utils/trace-id';

@Component({
  selector: 'app-overview',
  templateUrl: './overview.component.html',
  styleUrl: './overview.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, RouterLink, TraceIdComponent],
})
export class OverviewComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly api = inject(ApiService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly accountLabel: typeof accountLabel = accountLabel;
  protected readonly loading = signal(true);
  protected readonly error = signal<RequestFailure | null>(null);

  protected readonly accounts = signal<readonly AccountRow[]>([]);
  private readonly transactions = signal<readonly TransactionRow[]>([]);
  private readonly categories = signal<readonly CategoryRow[]>([]);

  private readonly currentMonthDateRange = currentMonthRange(new Date());

  protected readonly accountsById = computed<ReadonlyMap<number, AccountRow>>(
    () => new Map(this.accounts().map((account: AccountRow) => [account.id, account])),
  );

  protected readonly categoriesById = computed<ReadonlyMap<number, CategoryRow>>(
    () => new Map(this.categories().map((category: CategoryRow) => [category.id, category])),
  );

  protected readonly categoryPathsById = computed<ReadonlyMap<number, string>>(() =>
    categoryPaths(this.categories()),
  );

  protected readonly categoryAssignment = computed<CategoryAssignment>(() => {
    if (this.loading()) return { byTransactionId: new Map(), invalidPatterns: [] };
    return assignCategories({
      transactions: this.transactions(),
      categories: this.categories(),
      accountsById: this.accountsById(),
    });
  });

  protected readonly balancesByCurrency = computed<CurrencyBalance[]>(() =>
    totalBalancesByCurrency(this.accounts()),
  );

  protected readonly excludedAccountsCount = computed<number>(
    () => this.accounts().filter((account: AccountRow): boolean => account.balance === null).length,
  );

  protected readonly currentMonthSummary = computed<PeriodSummary>(() =>
    periodIncomeAndExpenses(this.transactions(), {
      assignment: this.categoryAssignment(),
      categoriesById: this.categoriesById(),
      range: this.currentMonthDateRange,
    }),
  );

  protected readonly topCategories = computed<ExpenseEntry[]>(() =>
    topExpenseCategories(this.transactions(), this.categoryAssignment(), {
      range: this.currentMonthDateRange,
      topN: 5,
      categoriesById: this.categoriesById(),
    }),
  );

  protected readonly recentRows = computed<readonly TransactionRow[]>(() =>
    recentTransactions(this.transactions(), 10),
  );

  protected categoryNameFor(item: ExpenseEntry): string {
    if ('uncategorised' in item) return this.i18n.t('overview.uncategorised');
    const path: string | undefined = this.categoryPathsById().get(item.category.id);
    return path ?? item.category.name;
  }

  protected counterpartyOrPurpose(transaction: TransactionRow): string {
    const name: string = (transaction.counterparty_name ?? '').trim();
    if (name !== '') return name;
    const purpose: string = (transaction.purpose ?? '').trim();
    return purpose !== '' ? purpose : '—';
  }

  protected excludedAccountsKey(): string {
    return this.excludedAccountsCount() === 1
      ? 'overview.excludedAccountsOne'
      : 'overview.excludedAccountsMany';
  }

  protected isNegative(amount: number): boolean {
    return amount < 0;
  }

  protected isPositive(amount: number): boolean {
    return amount > 0;
  }

  protected magnitude(amount: number): number {
    return Math.abs(amount);
  }

  constructor() {
    forkJoin({
      accounts: this.api.getAccounts(),
      transactions: this.api.getTransactions(),
      categories: this.api.getCategories(),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ accounts, transactions, categories }) => {
          this.accounts.set(accounts);
          this.transactions.set(transactions);
          this.categories.set(categories);
          this.loading.set(false);
        },
        error: (failure: unknown) => {
          this.error.set(requestFailureOf(failure));
          this.loading.set(false);
        },
      });
  }
}
