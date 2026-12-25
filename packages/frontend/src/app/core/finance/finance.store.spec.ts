import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  type TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryEditableFields, CategoryRow } from '@malva/shared/contracts/categories';
import type {
  TransactionEditableFields,
  TransactionRow,
} from '@malva/shared/contracts/transactions';
import { categoryRow } from '../utils/testing/category-row-fixture';
import {
  account,
  transaction,
  transactionsResponse,
} from '../../features/transactions/testing/transaction-fixture';
import { FinanceStore } from './finance.store';

describe('FinanceStore', () => {
  let httpMock: HttpTestingController;
  let store: FinanceStore;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    store = TestBed.inject(FinanceStore);
    store.refresh();
  });

  afterEach(() => {
    httpMock.verify();
  });

  function load(accounts: AccountRow[], rows: TransactionRow[]): void {
    httpMock.expectOne('/api/accounts').flush(accounts);
    httpMock.expectOne('/api/transactions').flush(transactionsResponse(rows));
    httpMock.expectOne('/api/categories').flush([]);
  }

  it('fetches accounts, transactions and categories exactly once', () => {
    expect(store.loading()).toBe(true);
    load([account({ id: 1 })], [transaction({ id: 1 })]);

    expect(store.loading()).toBe(false);
    expect(store.accounts().length).toBe(1);
    expect(store.transactions().length).toBe(1);
    expect(store.accountsById().get(1)?.id).toBe(1);
  });

  it('flags an error when a request fails', () => {
    httpMock.expectOne('/api/accounts').flush([]);
    httpMock.expectOne('/api/categories').flush([]);
    httpMock.expectOne('/api/transactions').flush('x', { status: 500, statusText: 'err' });

    expect(store.error()).toEqual({ traceId: null });
    expect(store.loading()).toBe(false);
  });

  it('assigns categories by pattern', () => {
    httpMock.expectOne('/api/accounts').flush([account({ id: 1 })]);
    httpMock
      .expectOne('/api/transactions')
      .flush(
        transactionsResponse([
          transaction({ id: 1, purpose: 'rent', booking_date: '2026-01-10' }),
          transaction({ id: 2, purpose: 'other', booking_date: '2026-03-10' }),
        ]),
      );
    httpMock
      .expectOne('/api/categories')
      .flush([categoryRow({ id: 7, name: 'Housing', pattern: 'rent', account_category: null })]);

    expect(store.categoryAssignment().byTransactionId.get(1)?.id).toBe(7);
    expect(store.categoryAssignment().byTransactionId.get(2)).toBeNull();
  });

  /** The first loaded row; the store's row objects are the ones an edit mutates. */
  function firstRow(): TransactionRow {
    const row: TransactionRow | undefined = store.transactions()[0];
    if (!row) throw new Error('no transaction loaded');
    return row;
  }

  /** Starts a save and answers its PATCH with `204`. */
  function save(row: TransactionRow, next: TransactionEditableFields): void {
    store
      .saveTransaction(row.id, {
        expected: { comment: row.comment, category_id: row.category_id },
        next,
      })
      .subscribe();
    httpMock
      .expectOne(`/api/transactions/${row.id}`)
      .flush(null, { status: 204, statusText: 'No Content' });
  }

  it('sends the starting values as expected and the edit as next', () => {
    load([], [transaction({ id: 1, comment: 'old', category_id: 7 })]);

    store
      .saveTransaction(1, {
        expected: { comment: 'old', category_id: 7 },
        next: { comment: 'new', category_id: null },
      })
      .subscribe();

    const req = httpMock.expectOne('/api/transactions/1');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({
      expected: { comment: 'old', category_id: 7 },
      next: { comment: 'new', category_id: null },
    });
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('mutates the stored row in place and bumps the revision on success', () => {
    load([], [transaction({ id: 1, comment: null, category_id: null })]);
    const row: TransactionRow = firstRow();

    save(row, { comment: 'Groceries', category_id: 8 });

    expect(firstRow()).toBe(row);
    expect(row.comment).toBe('Groceries');
    expect(row.category_id).toBe(8);
    expect(store.revision()).toBe(1);
  });

  it('recomputes the category assignment after a saved edit', () => {
    httpMock.expectOne('/api/accounts').flush([account({ id: 1 })]);
    httpMock
      .expectOne('/api/transactions')
      .flush(transactionsResponse([transaction({ id: 1, purpose: 'rent', category_id: null })]));
    httpMock
      .expectOne('/api/categories')
      .flush([
        categoryRow({ id: 7, name: 'Housing', pattern: 'rent', account_category: null }),
        categoryRow({ id: 8, name: 'Food', pattern: 'groceries', account_category: null }),
      ]);
    expect(store.categoryAssignment().byTransactionId.get(1)?.id).toBe(7);

    save(firstRow(), { comment: null, category_id: 8 });

    expect(store.categoryAssignment().byTransactionId.get(1)?.id).toBe(8);
  });

  /** Starts a bulk assign and answers its POST with `204`. */
  function assign(rows: TransactionRow[], umsatztypId: number | null): void {
    store.assignCategory(rows, umsatztypId).subscribe();
    httpMock
      .expectOne('/api/transactions/assign-category')
      .flush(null, { status: 204, statusText: 'No Content' });
  }

  it('posts the starting values of every row as expected, with the category as target', () => {
    load(
      [],
      [
        transaction({ id: 1, comment: 'old', category_id: 7 }),
        transaction({ id: 2, comment: null, category_id: null }),
      ],
    );
    const rows: TransactionRow[] = store.transactions().slice();

    store.assignCategory(rows, 8).subscribe();

    const req = httpMock.expectOne('/api/transactions/assign-category');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      items: [
        { id: 1, expected: { comment: 'old', category_id: 7 } },
        { id: 2, expected: { comment: null, category_id: null } },
      ],
      category_id: 8,
    });
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('mutates every assigned row in place and bumps the revision exactly once', () => {
    load(
      [],
      [
        transaction({ id: 1, category_id: 7 }),
        transaction({ id: 2, category_id: null }),
        transaction({ id: 3, category_id: 9 }),
      ],
    );
    const rows: TransactionRow[] = store.transactions().slice(0, 2);

    assign(rows, 8);

    expect(store.transactions()[0]).toBe(rows[0]);
    expect(store.transactions()[1]).toBe(rows[1]);
    expect(rows.map((row: TransactionRow) => row.category_id)).toEqual([8, 8]);
    expect(store.transactions()[2]?.category_id).toBe(9);
    expect(store.revision()).toBe(1);
  });

  it('clears the category of every assigned row when given null', () => {
    load([], [transaction({ id: 1, category_id: 7 }), transaction({ id: 2, category_id: 8 })]);

    assign(store.transactions().slice(), null);

    expect(store.transactions().map((row: TransactionRow) => row.category_id)).toEqual([
      null,
      null,
    ]);
    expect(store.revision()).toBe(1);
  });

  it('recomputes the category assignment after a bulk assign', () => {
    httpMock.expectOne('/api/accounts').flush([account({ id: 1 })]);
    httpMock
      .expectOne('/api/transactions')
      .flush(
        transactionsResponse([
          transaction({ id: 1, purpose: 'rent', category_id: null }),
          transaction({ id: 2, purpose: 'other', category_id: null }),
        ]),
      );
    httpMock
      .expectOne('/api/categories')
      .flush([
        categoryRow({ id: 7, name: 'Housing', pattern: 'rent', account_category: null }),
        categoryRow({ id: 8, name: 'Food', pattern: 'groceries', account_category: null }),
      ]);
    expect(store.categoryAssignment().byTransactionId.get(1)?.id).toBe(7);

    assign(store.transactions().slice(), 8);

    expect(store.categoryAssignment().byTransactionId.get(1)?.id).toBe(8);
    expect(store.categoryAssignment().byTransactionId.get(2)?.id).toBe(8);
  });

  it('throws when no rows are given, without sending a request', () => {
    load([], [transaction({ id: 1 })]);

    expect(() => store.assignCategory([], 8)).toThrow();
  });

  it('leaves the rows and the revision untouched when the bulk assign conflicts', () => {
    load([], [transaction({ id: 1, category_id: 7 }), transaction({ id: 2, category_id: null })]);
    const rows: TransactionRow[] = store.transactions().slice();
    let failure: unknown = null;

    store.assignCategory(rows, 8).subscribe({
      error: (error: unknown) => (failure = error),
    });
    httpMock
      .expectOne('/api/transactions/assign-category')
      .flush({ error: 'conflict', conflictIds: [2] }, { status: 409, statusText: 'Conflict' });

    expect(failure).not.toBeNull();
    expect(rows.map((row: TransactionRow) => row.category_id)).toEqual([7, null]);
    expect(store.revision()).toBe(0);
  });

  it('leaves the row and the revision untouched when the save fails', () => {
    load([], [transaction({ id: 1, comment: 'old', category_id: 7 })]);
    const row: TransactionRow = firstRow();
    let failure: unknown = null;

    store
      .saveTransaction(1, {
        expected: { comment: 'old', category_id: 7 },
        next: { comment: 'new', category_id: null },
      })
      .subscribe({
        error: (error: unknown) => (failure = error),
      });
    httpMock
      .expectOne('/api/transactions/1')
      .flush('changed elsewhere', { status: 409, statusText: 'Conflict' });

    expect(failure).not.toBeNull();
    expect(row.comment).toBe('old');
    expect(row.category_id).toBe(7);
    expect(store.revision()).toBe(0);
  });

  /** Loads the store with the given categories and no transactions. */
  function loadCategories(categories: CategoryRow[]): void {
    httpMock.expectOne('/api/accounts').flush([]);
    httpMock.expectOne('/api/transactions').flush(transactionsResponse([]));
    httpMock.expectOne('/api/categories').flush(categories);
  }

  it('posts a new category and appends the row the backend answers', () => {
    loadCategories([categoryRow({ id: 7, name: 'Housing' })]);
    const { id, ...editable }: CategoryRow = categoryRow({ name: 'Food' });
    let created: CategoryRow | null = null;

    store
      .saveCategory({ kind: 'create', fields: editable, taxTag: null })
      .subscribe((row: CategoryRow) => (created = row));
    const req = httpMock.expectOne('/api/categories');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ ...editable, taxTag: null });
    req.flush(categoryRow({ id: 9, name: 'Food' }), { status: 201, statusText: 'Created' });

    expect(id).toBe(1);
    expect(created).toEqual(categoryRow({ id: 9, name: 'Food' }));
    expect(store.categories().map((row: CategoryRow) => row.id)).toEqual([7, 9]);
  });

  it('puts an edit with the starting values as expected and replaces the row in place', () => {
    const housing: CategoryRow = categoryRow({ id: 7, name: 'Housing', pattern: 'rent' });
    loadCategories([housing, categoryRow({ id: 8, name: 'Food' })]);
    const { id, ...expected }: CategoryRow = housing;
    const next: CategoryEditableFields = { ...expected, name: 'Rent', pattern: 'miete' };

    store
      .saveCategory({
        kind: 'update',
        category: housing,
        next,
        taxTag: { expected: null, next: null },
      })
      .subscribe();
    const req = httpMock.expectOne('/api/categories/7');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ expected, next, taxTag: { expected: null, next: null } });
    req.flush(null, { status: 204, statusText: 'No Content' });

    expect(id).toBe(7);
    expect(store.categories().map((row: CategoryRow) => row.id)).toEqual([7, 8]);
    expect(store.categories()[0]).toEqual({ id: 7, ...next });
    expect(store.categories()[0]).not.toBe(housing);
  });

  it('leaves the categories untouched when the save fails', () => {
    const housing: CategoryRow = categoryRow({ id: 7, name: 'Housing' });
    loadCategories([housing]);
    const before: readonly CategoryRow[] = store.categories();
    const { id, ...expected }: CategoryRow = housing;
    let failure: unknown = null;

    store
      .saveCategory({
        kind: 'update',
        category: housing,
        next: { ...expected, name: 'Rent' },
        taxTag: { expected: null, next: null },
      })
      .subscribe({ error: (error: unknown) => (failure = error) });
    httpMock
      .expectOne('/api/categories/7')
      .flush('changed elsewhere', { status: 409, statusText: 'Conflict' });

    expect(id).toBe(7);
    expect(failure).not.toBeNull();
    expect(store.categories()).toBe(before);
    expect(store.categories()[0]?.name).toBe('Housing');
  });

  it('derives the root-to-leaf category paths', () => {
    loadCategories([
      categoryRow({ id: 1, name: 'Living' }),
      categoryRow({ id: 2, name: 'Housing', parent_id: 1 }),
    ]);

    expect(store.categoryPathsById().get(2)).toBe('Living / Housing');
  });

  it('replaces the account whose type was saved', () => {
    load([account({ id: 1, type: null }), account({ id: 2, type: null })], []);

    store.saveAccountType(store.accounts()[1], 'savings').subscribe();
    const req = httpMock.expectOne('/api/accounts/2/type');
    expect(req.request.body).toEqual({ expected: null, next: 'savings' });
    req.flush(null, { status: 204, statusText: 'No Content' });

    expect(store.accounts().map((row: AccountRow) => row.type)).toEqual([null, 'savings']);
  });

  describe('loading again', () => {
    /** The requests of a load that is still wanted; cancelled ones are left out. */
    function open(url: string): TestRequest {
      const requests: TestRequest[] = httpMock
        .match(url)
        .filter((request: TestRequest): boolean => !request.cancelled);
      expect(requests.length).toBe(1);
      return requests[0];
    }

    function answer(rows: TransactionRow[]): void {
      open('/api/accounts').flush([]);
      open('/api/transactions').flush(transactionsResponse(rows));
      open('/api/categories').flush([]);
    }

    it('keeps the data visible during a refresh and then replaces it', () => {
      load([], [transaction({ id: 1 })]);

      store.refresh();
      expect(store.loading()).toBe(false);
      expect(store.transactions().length).toBe(1);

      answer([transaction({ id: 1 }), transaction({ id: 2 })]);
      expect(store.transactions().length).toBe(2);
    });

    it('does not ask twice when a second page opens during the load', () => {
      store.refresh();
      load([], []);
      expect(store.loading()).toBe(false);
    });

    it('tries again after a failed load and clears the error', () => {
      httpMock.expectOne('/api/transactions').flush('x', { status: 500, statusText: 'err' });
      expect(store.error()).not.toBeNull();

      store.refresh();
      expect(store.error()).toBeNull();
      expect(store.loading()).toBe(true);
      answer([transaction({ id: 1 })]);
      expect(store.transactions().length).toBe(1);
    });

    it('drops an answer requested before a save, which would undo the save on screen', () => {
      load([], [transaction({ id: 1, comment: 'old' })]);
      const row: TransactionRow = firstRow();
      store.refresh();
      const stale: TestRequest = httpMock.expectOne('/api/transactions');

      save(row, { comment: 'new', category_id: null });

      expect(stale.cancelled).toBe(true);
      expect(firstRow().comment).toBe('new');
      answer([transaction({ id: 1, comment: 'new' })]);
      expect(firstRow().comment).toBe('new');
    });

    it('applies a save to the reloaded row when the edit began before the reload', () => {
      load([], [transaction({ id: 1, comment: 'old' })]);
      const edited: TransactionRow = firstRow();
      store.refresh();
      answer([transaction({ id: 1, comment: 'old' })]);
      expect(firstRow()).not.toBe(edited);

      save(edited, { comment: 'new', category_id: null });

      expect(firstRow().comment).toBe('new');
    });

    it('replaces a load on its way when the data changed', () => {
      store.reload();
      answer([transaction({ id: 1 })]);
      expect(store.transactions().length).toBe(1);
    });
  });

  it('is not loaded by a change before its first use', () => {
    load([], []);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);

    TestBed.inject(FinanceStore).reloadIfUsed();

    httpMock.expectNone('/api/transactions');
  });
});
