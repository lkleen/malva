import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type {
  TransactionAssignRequest,
  TransactionRow,
  TransactionUpdateRequest,
  TransactionsResponse,
} from '@malva/shared/contracts/transactions';
import type { DatePresetList, TableDensities } from '@malva/shared/contracts/user-settings';
import type {
  CategoryCreateRequest,
  CategoryEditableFields,
  CategoryRow,
  CategoryUpdateRequest,
} from '@malva/shared/contracts/categories';
import type { TaxSection, TaxSectionUpdateRequest } from '@malva/shared/contracts/tax-tags';
import type { HibiscusSource } from '@malva/shared/contracts/import';
import { categoryRow } from '../utils/testing/category-row-fixture';
import {
  transaction,
  transactionsResponse,
} from '../../features/transactions/testing/transaction-fixture';
import { ApiService, toTransactionRows } from './api.service';

describe('ApiService', () => {
  let service: ApiService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('requests /api/me', () => {
    service.getMe().subscribe();

    const req = httpMock.expectOne('/api/me');
    expect(req.request.method).toBe('GET');
    req.flush({
      user: 'lars@kleen.email',
      database: 'configured',
      dataSource: 'mariadb',
    });
  });

  it('requests /api/about', () => {
    service.getAbout().subscribe();

    const req = httpMock.expectOne('/api/about');
    expect(req.request.method).toBe('GET');
    req.flush({ version: '0.1.0', build: null });
  });

  it('requests /api/accounts', () => {
    service.getAccounts().subscribe();

    const req = httpMock.expectOne('/api/accounts');
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  it('requests /api/bank-connections', () => {
    service.getBankConnections().subscribe();

    const req = httpMock.expectOne('/api/bank-connections');
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  describe('bank connections', () => {
    interface RouteCase {
      name: string;
      call: () => void;
      method: string;
      url: string;
      body: unknown;
    }

    const cases: () => RouteCase[] = () => [
      {
        name: 'starts a setup',
        call: () =>
          service
            .startBankSetup({
              bank_code: '12345678',
              bank_name: 'Testbank',
              server_url: 'https://bank.test/fints',
              login_name: 'jane',
              customer_id: null,
              pin: 'secret',
            })
            .subscribe(),
        method: 'POST',
        url: '/api/bank-connections/setup',
        body: {
          bank_code: '12345678',
          bank_name: 'Testbank',
          server_url: 'https://bank.test/fints',
          login_name: 'jane',
          customer_id: null,
          pin: 'secret',
        },
      },
      {
        name: 'reads the setup',
        call: () => service.getBankSetup().subscribe(),
        method: 'GET',
        url: '/api/bank-connections/setup',
        body: null,
      },
      {
        name: 'chooses the setup TAN method',
        call: () =>
          service.chooseBankSetupTanMethod({ tan_method: '902', tan_medium: null }).subscribe(),
        method: 'POST',
        url: '/api/bank-connections/setup/tan-method',
        body: { tan_method: '902', tan_medium: null },
      },
      {
        name: 'answers the setup TAN',
        call: () => service.answerBankSetupTan({}).subscribe(),
        method: 'POST',
        url: '/api/bank-connections/setup/tan',
        body: {},
      },
      {
        name: 'completes the setup',
        call: () =>
          service
            .completeBankSetup({
              links: [],
              sync_interval: 'off',
              store_pin: false,
              first_sync: 'all',
            })
            .subscribe(),
        method: 'POST',
        url: '/api/bank-connections/setup/complete',
        body: { links: [], sync_interval: 'off', store_pin: false, first_sync: 'all' },
      },
      {
        name: 'cancels the setup',
        call: () => service.cancelBankSetup().subscribe(),
        method: 'DELETE',
        url: '/api/bank-connections/setup',
        body: null,
      },
      {
        name: 'lists the TAN methods',
        call: () => service.getBankConnectionTanMethods(3).subscribe(),
        method: 'GET',
        url: '/api/bank-connections/3/tan-methods',
        body: null,
      },
      {
        name: 'saves the settings',
        call: () =>
          service
            .updateBankConnectionSettings(3, {
              expected: { sync_interval: 'off', tan_method: '902', tan_medium: null },
              next: { sync_interval: 'daily', tan_method: '902', tan_medium: null },
            })
            .subscribe(),
        method: 'PUT',
        url: '/api/bank-connections/3/settings',
        body: {
          expected: { sync_interval: 'off', tan_method: '902', tan_medium: null },
          next: { sync_interval: 'daily', tan_method: '902', tan_medium: null },
        },
      },
      {
        name: 'stores a PIN',
        call: () => service.setBankConnectionPin(3, { pin: 'secret' }).subscribe(),
        method: 'PUT',
        url: '/api/bank-connections/3/pin',
        body: { pin: 'secret' },
      },
      {
        name: 'forgets the PIN',
        call: () => service.forgetBankConnectionPin(3).subscribe(),
        method: 'DELETE',
        url: '/api/bank-connections/3/pin',
        body: null,
      },
      {
        name: 'lists the bank accounts',
        call: () => service.getBankConnectionAccounts(3).subscribe(),
        method: 'GET',
        url: '/api/bank-connections/3/accounts',
        body: null,
      },
      {
        name: 'saves the account links',
        call: () =>
          service
            .updateBankConnectionAccounts(3, { links: [{ key: '1/', target: { kind: 'skip' } }] })
            .subscribe(),
        method: 'PUT',
        url: '/api/bank-connections/3/accounts',
        body: { links: [{ key: '1/', target: { kind: 'skip' } }] },
      },
      {
        name: 'starts a sync',
        call: () => service.syncBankConnection(3, { pin: 'secret' }).subscribe(),
        method: 'POST',
        url: '/api/bank-connections/3/sync',
        body: { pin: 'secret' },
      },
      {
        name: 'reads the sync state',
        call: () => service.getBankConnectionSync(3).subscribe(),
        method: 'GET',
        url: '/api/bank-connections/3/sync',
        body: null,
      },
      {
        name: 'answers the sync TAN',
        call: () => service.answerBankConnectionSyncTan(3, { tan: '123456' }).subscribe(),
        method: 'POST',
        url: '/api/bank-connections/3/sync/tan',
        body: { tan: '123456' },
      },
      {
        name: 'lists the runs',
        call: () => service.getBankConnectionRuns(3).subscribe(),
        method: 'GET',
        url: '/api/bank-connections/3/runs',
        body: null,
      },
      {
        name: 'removes a connection',
        call: () => service.deleteBankConnection(3).subscribe(),
        method: 'DELETE',
        url: '/api/bank-connections/3',
        body: null,
      },
    ];

    it('searches the bank directory with the query as a param', () => {
      service.searchBanks('Spark & Co').subscribe();

      const req = httpMock.expectOne(
        (r) => r.url === '/api/banks' && r.params.get('q') === 'Spark & Co',
      );
      expect(req.request.method).toBe('GET');
      req.flush([]);
    });

    it.each(cases().map((c: RouteCase): [string, RouteCase] => [c.name, c]))(
      '%s',
      (_name: string, route: RouteCase) => {
        route.call();

        const req = httpMock.expectOne(route.url);
        expect(req.request.method).toBe(route.method);
        expect(req.request.body).toEqual(route.body);
        req.flush(null);
      },
    );
  });

  it('requests every transaction at once, without paging or filter params', () => {
    service.getTransactions().subscribe();

    const req = httpMock.expectOne('/api/transactions');
    expect(req.request.method).toBe('GET');
    expect(req.request.params.keys()).toEqual([]);
    req.flush({ columns: [], rows: [] });
  });

  it('decodes the columnar transactions payload into raw rows', () => {
    const rows: TransactionRow[] = [transaction({ id: 1, purpose: 'A' }), transaction({ id: 2 })];
    let received: TransactionRow[] = [];
    service.getTransactions().subscribe((result: TransactionRow[]) => (received = result));

    httpMock.expectOne('/api/transactions').flush(transactionsResponse(rows));

    expect(received).toEqual(rows);
  });

  it('rejects a transaction row whose length does not match the columns', () => {
    const response: TransactionsResponse = { columns: ['id', 'account_id'], rows: [[1]] };

    expect(() => toTransactionRows(response)).toThrow(/1 values for 2 columns/);
  });

  it('patches one transaction with the expected and next values', () => {
    const request: TransactionUpdateRequest = {
      expected: { comment: null, category_id: 3 },
      next: { comment: 'Groceries', category_id: null },
    };
    service.updateTransaction(42, request).subscribe();

    const req = httpMock.expectOne('/api/transactions/42');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual(request);
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('posts the bulk category assignment', () => {
    const request: TransactionAssignRequest = {
      items: [
        { id: 1, expected: { comment: null, category_id: 3 } },
        { id: 2, expected: { comment: 'Rent', category_id: null } },
      ],
      category_id: 7,
    };
    service.assignCategory(request).subscribe();

    const req = httpMock.expectOne('/api/transactions/assign-category');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(request);
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('posts a new category and answers the stored row', () => {
    const request: CategoryCreateRequest = {
      name: 'Rent',
      number: null,
      pattern: 'rent',
      is_regex: false,
      kind: 'expense',
      parent_id: null,
      color: null,
      comment: null,
      account_id: null,
      account_category: null,
      skip_in_reports: false,
      taxTag: 'St-AB',
    };
    const stored: CategoryRow = categoryRow({
      id: 9,
      name: 'Rent',
      pattern: 'rent',
      kind: 'expense',
    });
    let received: CategoryRow | undefined = undefined;
    service.createCategory(request).subscribe((row: CategoryRow) => (received = row));

    const req = httpMock.expectOne('/api/categories');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(request);
    req.flush(stored, { status: 201, statusText: 'Created' });

    expect(received).toEqual(stored);
  });

  it('puts one category with the expected and next values', () => {
    const expected: CategoryEditableFields = {
      name: 'Rent',
      number: null,
      pattern: 'rent',
      is_regex: false,
      kind: 'expense',
      parent_id: null,
      color: null,
      comment: null,
      account_id: null,
      account_category: null,
      skip_in_reports: false,
    };
    const request: CategoryUpdateRequest = {
      expected,
      next: { ...expected, name: 'Housing', parent_id: 3 },
      taxTag: { expected: null, next: 'St-AB' },
    };
    service.updateCategory(9, request).subscribe();

    const req = httpMock.expectOne('/api/categories/9');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(request);
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('requests the table densities', () => {
    service.getTableDensities().subscribe();

    const req = httpMock.expectOne('/api/settings/table-densities');
    expect(req.request.method).toBe('GET');
    req.flush({});
  });

  it('puts the whole table density map as JSON', () => {
    const densities: TableDensities = { categories: 'compact' };
    service.saveTableDensities(densities).subscribe();

    const req = httpMock.expectOne('/api/settings/table-densities');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(densities);
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('requests the tax tags', () => {
    service.getTaxTags().subscribe();

    const req = httpMock.expectOne('/api/tax-tags');
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  it('requests, creates, updates and deletes tax sections', () => {
    const section: TaxSection = {
      code: 'St-X',
      name: 'X',
      form: null,
      belongs: null,
      excludes: null,
      receipts: null,
      note: null,
    };
    service.getTaxSections().subscribe();
    const get = httpMock.expectOne('/api/tax-sections');
    expect(get.request.method).toBe('GET');
    get.flush([]);

    service.createTaxSection(section).subscribe();
    const post = httpMock.expectOne('/api/tax-sections');
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual(section);
    post.flush(section, { status: 201, statusText: 'Created' });

    const request: TaxSectionUpdateRequest = { expected: section, next: { ...section, name: 'Y' } };
    service.updateTaxSection('St-X', request).subscribe();
    const put = httpMock.expectOne('/api/tax-sections/St-X');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual(request);
    put.flush(null, { status: 204, statusText: 'No Content' });

    service.deleteTaxSection('St-X').subscribe();
    const del = httpMock.expectOne('/api/tax-sections/St-X');
    expect(del.request.method).toBe('DELETE');
    del.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('requests the date presets', () => {
    service.getDatePresets().subscribe();

    const req = httpMock.expectOne('/api/settings/date-presets');
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  it('puts the whole date preset list', () => {
    const presets: DatePresetList = [
      { id: 'a', name: null, kind: 'relative', unit: 'month', offset: 0, count: 1 },
    ];
    service.saveDatePresets(presets).subscribe();

    const req = httpMock.expectOne('/api/settings/date-presets');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(presets);
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('deletes the stored date presets', () => {
    service.resetDatePresets().subscribe();

    const req = httpMock.expectOne('/api/settings/date-presets');
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  describe('import', () => {
    const source: HibiscusSource = {
      host: 'db',
      port: 3306,
      name: 'hibiscus',
      user: 'u',
      password: 'p',
    };

    it('requests /api/import/status', () => {
      service.getImportStatus().subscribe();
      const req = httpMock.expectOne('/api/import/status');
      expect(req.request.method).toBe('GET');
      req.flush({ available: true, reason: null });
    });

    it('posts the source to the test route', () => {
      service.testHibiscusImport(source).subscribe();
      const req = httpMock.expectOne('/api/import/hibiscus/test');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual(source);
      req.flush({ ok: false, contents: null, error: 'x' });
    });

    it('posts the source to the import route', () => {
      service.importHibiscus(source).subscribe();
      const req = httpMock.expectOne('/api/import/hibiscus');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual(source);
      req.flush({});
    });
  });

  describe('database, access and users', () => {
    const connection = { host: 'db', port: 5432, name: 'malva', user: 'malva' };

    it.each([
      ['GET', '/api/database', (): unknown => service.getDatabase().subscribe()],
      ['PUT', '/api/database', (): unknown => service.saveDatabase(connection).subscribe()],
      ['POST', '/api/database/test', (): unknown => service.testDatabase(connection).subscribe()],
      ['POST', '/api/access-request', (): unknown => service.requestAccess().subscribe()],
      ['GET', '/api/users', (): unknown => service.getUsers().subscribe()],
      [
        'PUT',
        '/api/users/a%2Fb%3F%40example.com',
        (): unknown => service.setUserRole('a/b?@example.com', { role: 'viewer' }).subscribe(),
      ],
      [
        'DELETE',
        '/api/users/a%2Fb%3F%40example.com',
        (): unknown => service.removeUser('a/b?@example.com').subscribe(),
      ],
    ] as const)('%s %s', (method: string, url: string, call: () => unknown) => {
      call();
      httpMock.expectOne({ method, url }).flush(null);
    });
  });
});
