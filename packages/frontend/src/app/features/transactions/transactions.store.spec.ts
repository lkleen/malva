import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { categoryRow } from '../../core/utils/testing/category-row-fixture';
import { ShownTransactions } from '../../core/finance/shown-transactions';
import { account, transaction, transactionsResponse } from './testing/transaction-fixture';
import { TransactionsStore } from './transactions.store';

describe('TransactionsStore', () => {
  let httpMock: HttpTestingController;
  let store: TransactionsStore;
  let filter: FilterStore;
  let finance: FinanceStore;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), TransactionsStore],
    });
    httpMock = TestBed.inject(HttpTestingController);
    store = TestBed.inject(TransactionsStore);
    filter = TestBed.inject(FilterStore);
    finance = TestBed.inject(FinanceStore);
    httpMock.expectOne('/api/settings/date-presets').flush([]);
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
  });

  /** Answers the load that creating the store has started. */
  function load(accounts: AccountRow[], rows: TransactionRow[]): void {
    httpMock.expectOne('/api/accounts').flush(accounts);
    httpMock.expectOne('/api/transactions').flush(transactionsResponse(rows));
    httpMock.expectOne('/api/categories').flush([]);
  }

  function shownIds(): number[] {
    return store.filteredTransactions().map((row: TransactionRow): number => row.id);
  }

  /** Types into the search field and lets the debounce elapse. */
  function search(text: string): void {
    filter.searchInput.set(text);
    TestBed.tick();
    vi.advanceTimersByTime(300);
  }

  it('describes the account selection as one line', () => {
    load([account({ id: 1 }), account({ id: 2 }), account({ id: 3 })], []);
    expect(store.accountsText()).toBe('All accounts');

    filter.excludedAccountIds.set(new Set<number>([3]));
    expect(store.accountsText()).toBe('2 of 3 accounts');
  });

  it('has no row filter while nothing restricts', () => {
    load([], [transaction()]);

    expect(store.rowFilter()).toBeNull();
    expect(store.filteredTransactions()).toBe(finance.transactions());
  });

  it('filters by excluded account and booking date', () => {
    load(
      [],
      [
        transaction({ id: 1, account_id: 1, booking_date: '2026-01-10' }),
        transaction({ id: 2, account_id: 2, booking_date: '2026-01-20' }),
        transaction({ id: 3, account_id: 1, booking_date: '2026-03-01', value_date: '2026-01-31' }),
      ],
    );

    filter.excludedAccountIds.set(new Set([2]));
    expect(shownIds()).toEqual([1, 3]);

    filter.setRange({ from: '2026-01-01', to: '2026-01-31' });
    expect(shownIds()).toEqual([1]);
  });

  it('has the status footer count its rows while the page is open', () => {
    load([], [transaction({ id: 1, account_id: 1 }), transaction({ id: 2, account_id: 2 })]);
    const shown: ShownTransactions = TestBed.inject(ShownTransactions);
    filter.excludedAccountIds.set(new Set([2]));
    expect(shown.rows().length).toBe(1);

    // The next page takes over: accounts and search no longer apply, the period does.
    shown.use(finance.transactions)();
    expect(shown.rows().length).toBe(2);
  });

  describe('category filter', () => {
    function loadCategorised(): void {
      httpMock.expectOne('/api/accounts').flush([account({ id: 1 })]);
      httpMock
        .expectOne('/api/transactions')
        .flush(
          transactionsResponse([
            transaction({ id: 1, category_id: 1 }),
            transaction({ id: 2, category_id: 2 }),
            transaction({ id: 3, purpose: 'rent' }),
            transaction({ id: 4 }),
          ]),
        );
      httpMock
        .expectOne('/api/categories')
        .flush([
          categoryRow({ id: 1, name: 'Living', pattern: null }),
          categoryRow({ id: 2, name: 'Power', parent_id: 1, pattern: null }),
          categoryRow({ id: 3, name: 'Rent', parent_id: 1, pattern: 'rent' }),
        ]);
    }

    it('shows a category with its subcategories, also those matched by pattern', () => {
      loadCategorised();
      filter.category.set(1);
      expect(shownIds()).toEqual([1, 2, 3]);
      expect(store.categoryText()).toBe('Living');
      filter.category.set(3);
      expect(shownIds()).toEqual([3]);
      expect(store.categoryText()).toBe('Living / Rent');
    });

    it('shows what has no category', () => {
      loadCategorised();
      filter.category.set('none');
      expect(shownIds()).toEqual([4]);
      expect(store.categoryText()).toBe('Uncategorised');
    });

    it('drops a transaction from the filter when it gets another category', () => {
      loadCategorised();
      filter.category.set('none');
      finance.assignCategory(store.filteredTransactions(), 2).subscribe();
      httpMock
        .expectOne('/api/transactions/assign-category')
        .flush(null, { status: 204, statusText: 'No Content' });
      expect(shownIds()).toEqual([]);
    });
  });

  it('applies the search only after the debounce, over the table columns', () => {
    load(
      [account({ id: 1, label: 'Checking' })],
      [
        transaction({ id: 1, purpose: 'rent' }),
        transaction({ id: 2, purpose: 'groceries' }),
        transaction({ id: 3, account_id: 1, purpose: 'RENT garage' }),
      ],
    );

    filter.searchInput.set('rent');
    TestBed.tick();
    vi.advanceTimersByTime(299);
    expect(store.rowFilter()).toBeNull();

    vi.advanceTimersByTime(1);
    expect(shownIds()).toEqual([1, 3]);

    search('checking');
    expect(shownIds()).toEqual([1, 2, 3]);
  });

  it('treats a blank search as no filter', () => {
    load([], [transaction()]);
    search('   ');

    expect(store.rowFilter()).toBeNull();
  });

  it('keeps the row filter instance when an edit bumps the revision', () => {
    load([], [transaction({ id: 1 })]);
    filter.setRange({ from: '2026-01-01', to: '2026-12-31' });
    const before: ReturnType<typeof store.rowFilter> = store.rowFilter();

    finance
      .saveTransaction(1, {
        expected: { comment: null, category_id: null },
        next: { comment: 'edited', category_id: null },
      })
      .subscribe();
    httpMock
      .expectOne('/api/transactions/1')
      .flush(null, { status: 204, statusText: 'No Content' });

    expect(store.rowFilter()).toBe(before);
  });
});
