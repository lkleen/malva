import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import type { AccountRow, AccountType } from '@malva/shared/contracts/accounts';
import type { CategoryRow, CategoryUpdateRequest } from '@malva/shared/contracts/categories';
import type {
  TransactionAssignItem,
  TransactionAssignRequest,
  TransactionEditableFields,
  TransactionRow,
  TransactionUpdateRequest,
} from '@malva/shared/contracts/transactions';
import { Observable, Subscription, forkJoin, map, tap } from 'rxjs';
import { ApiService } from '../services/api.service';
import { categoryColors } from '../utils/category-color';
import { assignCategories, type CategoryAssignment } from '../utils/category-matching';
import { categoryPaths } from '../utils/category-path';
import { type RequestFailure, requestFailureOf } from '../utils/trace-id';
import { editableFieldsOf, type CategorySave } from './category-save';

/**
 * The user's accounts, transactions and categories: loaded here once and shared by every page, so
 * all of them show the same rows and an edit made in one is seen by the others.
 *
 * A page calls {@link refresh} when it opens. Data that is already there stays visible while the
 * new answer is on its way. An answer requested before a save succeeded may lack that save, so a
 * save that overtakes a load starts the load again.
 */
@Injectable({ providedIn: 'root' })
export class FinanceStore {
  private readonly api = inject(ApiService);

  readonly accounts = signal<readonly AccountRow[]>([]);
  readonly transactions = signal<readonly TransactionRow[]>([]);
  readonly categories = signal<readonly CategoryRow[]>([]);
  /** Until the first load has ended; a later refresh does not set it again. */
  readonly loading = signal<boolean>(true);
  /** Why the last load failed. */
  readonly error = signal<RequestFailure | null>(null);

  /**
   * Bumped after every saved transaction edit. Views that derive something from the transactions
   * read it, because an edit mutates its row instead of replacing it.
   */
  readonly revision = signal<number>(0);

  private requested = false;
  private loaded = false;
  private request: Subscription = Subscription.EMPTY;

  readonly accountsById = computed<ReadonlyMap<number, AccountRow>>(
    () => new Map(this.accounts().map((account: AccountRow) => [account.id, account])),
  );

  readonly categoriesById = computed<ReadonlyMap<number, CategoryRow>>(
    () => new Map(this.categories().map((category: CategoryRow) => [category.id, category])),
  );

  /** Every category's root-to-leaf name path, computed once per load rather than per cell. */
  readonly categoryPathsById = computed<ReadonlyMap<number, string>>(() =>
    categoryPaths(this.categories()),
  );

  /** The colour each category is shown in, own or inherited; none has no entry. */
  readonly categoryColorsById = computed<ReadonlyMap<number, string>>(() =>
    categoryColors(this.categories()),
  );

  /**
   * Every transaction's category (stored id or pattern match), over ALL transactions — never the
   * filters, so a transaction's category does not depend on what is currently shown.
   */
  readonly categoryAssignment = computed<CategoryAssignment>(() => {
    this.revision(); // Recompute after an in-place edit (see `saveTransaction`).
    if (this.loading()) return { byTransactionId: new Map(), invalidPatterns: [] };
    return assignCategories({
      transactions: this.transactions(),
      categories: this.categories(),
      accountsById: this.accountsById(),
    });
  });

  constructor() {
    inject(DestroyRef).onDestroy((): void => this.request.unsubscribe());
  }

  /** Fetches everything, unless a load is on its way already. */
  refresh(): void {
    if (this.request.closed) this.load();
  }

  /** Fetches everything again because the data changed; replaces a load on its way. */
  reload(): void {
    this.load();
  }

  /** {@link reload} for a change nobody may be looking at: does nothing before the first use. */
  reloadIfUsed(): void {
    if (this.requested) this.load();
  }

  /**
   * Saves an edit to a stored transaction. `edit.expected` holds the values the edit started from,
   * not the current ones: after a reload in between, those may be somebody else's, and the backend
   * must answer `409` instead of overwriting them. On success the row is mutated in place instead of
   * replaced: swapping the row or the array would reset PrimeNG's page (`transactions-table`
   * skill §3). `revision` then tells the derived views that the stored values changed. Errors
   * propagate to the caller, and the row stays untouched.
   */
  saveTransaction(id: number, edit: TransactionUpdateRequest): Observable<void> {
    return this.api
      .updateTransaction(id, edit)
      .pipe(tap((): void => this.applyToTransactions([id], edit.next)));
  }

  /**
   * Assigns one category (or none, when `categoryId` is null) to several stored transactions in a
   * single request. Each item carries the row's current `comment` and `category_id` as
   * `expected`, so a stale row makes the backend answer `409`. On success every row is mutated in
   * place and `revision` is bumped once, like `saveTransaction`. Errors propagate, and the rows
   * stay untouched.
   */
  assignCategory(rows: readonly TransactionRow[], categoryId: number | null): Observable<void> {
    if (rows.length === 0) throw new Error('assignCategory needs at least one transaction');
    const items: TransactionAssignItem[] = rows.map(
      (row: TransactionRow): TransactionAssignItem => ({
        id: row.id,
        expected: { comment: row.comment, category_id: row.category_id },
      }),
    );
    const request: TransactionAssignRequest = { items, category_id: categoryId };
    return this.api.assignCategory(request).pipe(
      tap((): void =>
        this.applyToTransactions(
          rows.map((row: TransactionRow): number => row.id),
          { category_id: categoryId },
        ),
      ),
    );
  }

  /**
   * Creates or updates a category and answers it as stored. A create appends the row the backend
   * answers; an update replaces the stored row at the same position with the saved values. Neither
   * touches the tax tags: the backend saves the tag with the category. Both swap the array rather
   * than mutating it, so everything derived from it recomputes. Errors propagate, and `categories`
   * stays untouched.
   */
  saveCategory(save: CategorySave): Observable<CategoryRow> {
    if (save.kind === 'create') {
      return this.api.createCategory({ ...save.fields, taxTag: save.taxTag }).pipe(
        tap((row: CategoryRow): void => {
          this.categories.update((rows: readonly CategoryRow[]) => [...rows, row]);
          this.reloadOvertaken();
        }),
      );
    }
    const id: number = save.category.id;
    const request: CategoryUpdateRequest = {
      expected: editableFieldsOf(save.category),
      next: save.next,
      taxTag: save.taxTag,
    };
    return this.api.updateCategory(id, request).pipe(
      map((): CategoryRow => ({ id, ...save.next })),
      tap((row: CategoryRow): void => {
        this.categories.update((rows: readonly CategoryRow[]) =>
          rows.map((category: CategoryRow): CategoryRow => (category.id === id ? row : category)),
        );
        this.reloadOvertaken();
      }),
    );
  }

  /** Saves the account's type. Errors propagate, and `accounts` stays untouched. */
  saveAccountType(account: AccountRow, next: AccountType | null): Observable<void> {
    return this.api.updateAccountType(account.id, { expected: account.type, next }).pipe(
      tap((): void => {
        this.accounts.update((rows: readonly AccountRow[]) =>
          rows.map((row: AccountRow): AccountRow =>
            row.id === account.id ? { ...row, type: next } : row,
          ),
        );
        this.reloadOvertaken();
      }),
    );
  }

  /** By id: a reload since the edit began has replaced the row objects the editor still holds. */
  private applyToTransactions(
    saved: readonly number[],
    values: Partial<TransactionEditableFields>,
  ): void {
    const ids: ReadonlySet<number> = new Set<number>(saved);
    for (const row of this.transactions()) {
      if (ids.has(row.id)) Object.assign(row, values);
    }
    this.revision.update((value: number) => value + 1);
    this.reloadOvertaken();
  }

  private reloadOvertaken(): void {
    if (!this.request.closed) this.load();
  }

  private load(): void {
    this.request.unsubscribe();
    this.requested = true;
    this.error.set(null);
    this.loading.set(!this.loaded);
    this.request = forkJoin({
      accounts: this.api.getAccounts(),
      transactions: this.api.getTransactions(),
      categories: this.api.getCategories(),
    }).subscribe({
      next: ({ accounts, transactions, categories }): void => {
        this.accounts.set(accounts);
        this.transactions.set(transactions);
        this.categories.set(categories);
        this.loaded = true;
        this.loading.set(false);
      },
      error: (failure: unknown): void => {
        this.error.set(requestFailureOf(failure));
        this.loading.set(false);
      },
    });
  }
}
