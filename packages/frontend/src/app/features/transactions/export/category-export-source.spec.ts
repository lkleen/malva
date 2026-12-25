import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { TaxSection } from '@malva/shared/contracts/tax-tags';
import { FilterStore } from '../../../core/finance/filter.store';
import { categoryRow } from '../../../core/utils/testing/category-row-fixture';
import { account, transaction, transactionsResponse } from '../testing/transaction-fixture';
import { provideTransactionsView } from '../testing/transactions-view';
import { CategoryExportSource } from './category-export-source';
import type { ExportDocument, ExportOptions, ExportScope } from './export.model';

const section = (code: string, name: string): TaxSection => ({
  code,
  name,
  form: null,
  belongs: null,
  excludes: null,
  receipts: null,
  note: null,
});
const SECTIONS: TaxSection[] = [section('St-A', 'Work'), section('St-B', 'Health')];
const SCOPE: ExportScope = { period: 'All dates', accounts: 'All accounts', search: null };
const OPTIONS: ExportOptions = {
  format: 'csv',
  depth: 'all',
  taxSections: null,
  page: { format: 'a4', orientation: 'portrait', fit: 'shrink' },
};

describe('CategoryExportSource', () => {
  let source: CategoryExportSource;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTransactionsView()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    source = TestBed.inject(CategoryExportSource);
    httpMock.expectOne('/api/settings/date-presets').flush([]);
    httpMock.expectOne('/api/accounts').flush([account({ id: 1 })]);
    httpMock
      .expectOne('/api/categories')
      .flush([
        categoryRow({ id: 1, name: 'Work', pattern: 'work' }),
        categoryRow({ id: 2, name: 'Health', pattern: 'doctor' }),
        categoryRow({ id: 3, name: 'Sub', parent_id: 2, pattern: 'pharmacy' }),
      ]);
    httpMock
      .expectOne('/api/transactions')
      .flush(
        transactionsResponse([
          transaction({ id: 1, counterparty_name: 'tx-work', purpose: 'work', amount: -10 }),
          transaction({ id: 2, counterparty_name: 'tx-doc', purpose: 'doctor', amount: -20 }),
          transaction({ id: 3, counterparty_name: 'tx-pharm', purpose: 'pharmacy', amount: 30 }),
          transaction({ id: 4, counterparty_name: 'tx-none', purpose: 'other', amount: -50 }),
        ]),
      );
  });

  afterEach(() => httpMock.verify());

  function loadSections(): void {
    source.prepare();
    httpMock.expectOne('/api/tax-tags').flush([
      { category_id: 1, code: 'St-A' },
      { category_id: 2, code: 'St-B' },
    ]);
    httpMock.expectOne('/api/tax-sections').flush(SECTIONS);
  }

  function names(doc: ExportDocument): unknown[] {
    return doc.rows.filter((row) => row.kind !== 'total').map((row) => row.cells[0]);
  }

  it('exports the category tree with sums and the transactions as leaves', () => {
    const doc: ExportDocument = source.build(OPTIONS, SCOPE);
    expect(names(doc)).toEqual([
      'Health',
      'Sub',
      'tx-pharm',
      'tx-doc',
      'Work',
      'tx-work',
      'Unassigned',
      'tx-none',
    ]);
    expect(doc.columns.map((column) => column.header)).toEqual([
      'Name',
      'Date',
      'Amount',
      'Purpose',
      'Income',
      'Expenses',
      'Account',
    ]);
    // Health: its own -20 and Sub's 30
    expect(doc.rows[0].cells).toEqual(['Health', null, 10, null, 30, -20, null]);
    expect(doc.scope).toBe(SCOPE);
    expect(source.maxDepth()).toBe(2);
  });

  it('covers only what passes the filters of the view', () => {
    TestBed.inject(FilterStore).category.set(2);
    expect(names(source.build(OPTIONS, SCOPE))).toEqual([
      'Health',
      'Sub',
      'tx-pharm',
      'tx-doc',
      'Unassigned',
    ]);
  });

  it('limits the export to the categories of the chosen sections, inherited ones included', () => {
    loadSections();
    expect(source.taxSections()).toEqual(SECTIONS);
    const doc: ExportDocument = source.build({ ...OPTIONS, taxSections: ['St-B'] }, SCOPE);
    expect(names(doc)).toEqual(['Health', 'Sub', 'tx-pharm', 'tx-doc']);
    expect(doc.scope.taxSections).toBe('Tax sections: St-B');
  });

  it('throws for a limit before the sections are loaded', () => {
    expect(source.taxSections()).toBeNull();
    expect(() => source.build({ ...OPTIONS, taxSections: ['St-A'] }, SCOPE)).toThrowError(
      /not loaded/,
    );
  });
});
