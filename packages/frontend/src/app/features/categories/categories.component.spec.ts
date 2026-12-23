import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { config } from 'rxjs';
import type { MockInstance } from 'vitest';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryRow } from '@malva/shared/contracts/categories';
import type { TaxSection, TaxTag } from '@malva/shared/contracts/tax-tags';
import { installMutationObserverMock } from '../../core/utils/testing/mutation-observer-mock';
import { categoryRow } from '../../core/utils/testing/category-row-fixture';
import type {
  DataTableContextMenuParams,
  DataTableMenuItem,
  DataTableOptions,
} from '../../shared/components/data-table/data-table.model';
import { TableDensityService } from '../../core/services/table-density.service';
import type { TableDensity } from '@malva/shared/contracts/user-settings';
import { account } from '../transactions/testing/transaction-fixture';
import { CategoriesComponent } from './categories.component';
import { CategoryDialogs } from './category-dialogs';
import { CategoriesStore } from './categories.store';
import { TaxSectionDialogs } from './tax-section-dialog/tax-section-dialogs';
import { TRACE_ID_A, TRACE_ID_B, serverError } from '../../core/utils/testing/traced-response';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Column order in the rendered table (the hidden `id` column has no cell).
const COL = {
  name: 0,
  number: 1,
  taxSection: 2,
  type: 3,
  pattern: 4,
  isRegex: 5,
  color: 6,
  comment: 7,
  flags: 8,
  account: 9,
  accountCategory: 10,
} as const;

describe('CategoriesComponent', () => {
  let fixture: ComponentFixture<CategoriesComponent>;
  let httpMock: HttpTestingController;
  let root: HTMLElement;

  beforeEach(() => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      imports: [CategoriesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(CategoriesComponent);
    httpMock = TestBed.inject(HttpTestingController);
    root = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    await wait(50);
    fixture.detectChanges();
  }

  async function load(
    categories: CategoryRow[],
    params: {
      readonly accounts?: AccountRow[];
      readonly tags?: TaxTag[];
      readonly sections?: TaxSection[];
    } = {},
  ): Promise<void> {
    fixture.detectChanges();
    httpMock.expectOne('/api/tax-tags').flush(params.tags ?? []);
    httpMock.expectOne('/api/tax-sections').flush(params.sections ?? []);
    httpMock.expectOne('/api/accounts').flush(params.accounts ?? []);
    httpMock.expectOne('/api/categories').flush(categories);
    httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
    httpMock.expectOne('/api/settings/table-densities').flush({});
    await settle();
  }

  function bodyRows(): HTMLTableRowElement[] {
    return Array.from(root.querySelectorAll<HTMLTableRowElement>('tbody tr')).filter(
      (row) => !row.querySelector('td[colspan]'),
    );
  }

  function cellText(row: HTMLTableRowElement, col: number): string {
    return row.children[col]?.textContent?.trim() ?? '';
  }

  function rowByName(name: string): HTMLTableRowElement {
    const row = bodyRows().find((r) => cellText(r, COL.name) === name);
    if (!row) throw new Error(`row "${name}" not rendered`);
    return row;
  }

  it('renders the categories as a tree, children under their parent', async () => {
    await load([
      categoryRow({ id: 3, name: 'Bakery', parent_id: 1 }),
      categoryRow({ id: 2, name: 'Zoo' }),
      categoryRow({ id: 1, name: 'Food' }),
    ]);

    expect(bodyRows().map((r) => cellText(r, COL.name))).toEqual(['Food', 'Bakery', 'Zoo']);
    expect(
      rowByName('Food').querySelector('p-treetabletoggler, p-treeTableToggler'),
    ).not.toBeNull();
  });

  it('translates the kind, showing null as any', async () => {
    await load([
      categoryRow({ id: 1, name: 'a', kind: 'expense' }),
      categoryRow({ id: 2, name: 'b', kind: 'income' }),
      categoryRow({ id: 3, name: 'c', kind: null }),
      categoryRow({ id: 4, name: 'd', kind: null }),
    ]);

    expect(cellText(rowByName('a'), COL.type)).toBe('Expense');
    expect(cellText(rowByName('b'), COL.type)).toBe('Income');
    expect(cellText(rowByName('c'), COL.type)).toBe('Any');
    expect(cellText(rowByName('d'), COL.type)).toBe('Any');
  });

  it('shows yes/no for the is_regex boolean column', async () => {
    await load([
      categoryRow({ id: 1, name: 'a', is_regex: true, color: '#010203' }),
      categoryRow({ id: 2, name: 'b', is_regex: false }),
    ]);

    expect(cellText(rowByName('a'), COL.isRegex)).toBe('Yes');
    expect(cellText(rowByName('b'), COL.isRegex)).toBe('No');
  });

  it('shows yes/no for the skip_in_reports boolean', async () => {
    await load([
      categoryRow({ id: 1, name: 'a', skip_in_reports: true }),
      categoryRow({ id: 2, name: 'b', skip_in_reports: false }),
    ]);

    expect(cellText(rowByName('a'), COL.flags)).toBe('Yes');
    expect(cellText(rowByName('b'), COL.flags)).toBe('No');
  });

  it('resolves the account to its label, falling back to the holder name; null is a dash', async () => {
    await load(
      [
        categoryRow({ id: 1, name: 'a', account_id: 1 }),
        categoryRow({ id: 2, name: 'b', account_id: 2 }),
        categoryRow({ id: 3, name: 'c', account_id: null }),
      ],
      {
        accounts: [
          account({ id: 1, label: 'Checking' }),
          account({ id: 2, label: null, holder_name: 'Jane Doe' }),
        ],
      },
    );

    expect(cellText(rowByName('a'), COL.account)).toBe('Checking');
    expect(cellText(rowByName('b'), COL.account)).toBe('Jane Doe');
    expect(cellText(rowByName('c'), COL.account)).toBe('—');
  });

  it('shows a colour swatch for a hex color, none when null', async () => {
    await load([
      categoryRow({ id: 1, name: 'a', color: '#0a141e' }),
      categoryRow({ id: 2, name: 'b', color: null }),
    ]);

    const swatch: HTMLElement | null = rowByName('a').querySelector('.category-color-cell__swatch');
    expect(swatch?.style.backgroundColor).toBe('#0a141e');
    expect(cellText(rowByName('a'), COL.color)).toBe('#0a141e');
    expect(rowByName('b').querySelector('.category-color-cell__swatch')).toBeNull();
    expect(cellText(rowByName('b'), COL.color)).toBe('—');
  });

  it('renders a ribbon with a Filter, a View and a Tax tab', async () => {
    await load([categoryRow({ id: 1, name: 'Food' })]);

    const tabs: string[] = Array.from(root.querySelectorAll('.ribbon__tab')).map(
      (t) => t.firstChild?.textContent?.trim() ?? '',
    );
    expect(tabs).toEqual(['Filter', 'View', 'Tax']);
  });

  it("opens the tax sections dialog from the Tax band's button", async () => {
    await load([categoryRow({ id: 1, name: 'Food' })]);
    const dialogs: TaxSectionDialogs = fixture.debugElement.injector.get(TaxSectionDialogs);
    const open: MockInstance<TaxSectionDialogs['open']> = vi
      .spyOn(dialogs, 'open')
      .mockImplementation(() => undefined);
    const taxTab: HTMLElement | undefined = Array.from(
      root.querySelectorAll<HTMLElement>('.ribbon__tab'),
    ).find((tab: HTMLElement): boolean => tab.firstChild?.textContent?.trim() === 'Tax');
    if (!taxTab) throw new Error('Tax ribbon tab not rendered');
    taxTab.click();
    await settle();

    const button: HTMLButtonElement | undefined = Array.from(
      root.querySelectorAll<HTMLButtonElement>('.ribbon__band .filters__action'),
    ).find((b: HTMLButtonElement): boolean => b.textContent?.trim() === 'Tax sections…');
    if (!button) throw new Error('Tax sections… button not rendered');
    button.click();

    expect(open).toHaveBeenCalledTimes(1);
  });

  it('filters the tree with the search field and shows the text as ribbon state', async () => {
    await load([categoryRow({ id: 1, name: 'Food' }), categoryRow({ id: 2, name: 'Zoo' })]);
    const input: HTMLInputElement = root.querySelector<HTMLInputElement>('#categories-search')!;

    input.value = 'zoo';
    input.dispatchEvent(new Event('input'));
    await settle();

    expect(bodyRows().map((r) => cellText(r, COL.name))).toEqual(['Zoo']);
    expect(root.querySelector('.ribbon__state')?.textContent).toContain('"zoo"');
    expect(root.querySelector('#filter-search')).toBeNull();
  });

  it('puts the expand/collapse buttons into the View band', async () => {
    await load([
      categoryRow({ id: 1, name: 'Food' }),
      categoryRow({ id: 2, name: 'Bakery', parent_id: 1 }),
    ]);

    const band: HTMLElement | null = root.querySelector('#categories-panel-view');
    expect(band?.querySelectorAll('button').length).toBeGreaterThanOrEqual(2);
  });

  it('applies the density from the service to the table', async () => {
    const densities: TableDensityService = TestBed.inject(TableDensityService);
    vi.spyOn(densities, 'densityFor').mockReturnValue(signal<TableDensity>('compact'));

    await load([categoryRow({ id: 1, name: 'Food' })]);

    expect(root.querySelector('app-data-table')?.className).toContain('table-density-compact');
  });

  it('shows an error when the categories cannot be loaded', async () => {
    fixture.detectChanges();
    httpMock.expectOne('/api/accounts').flush([]);
    httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
    httpMock.expectOne('/api/settings/table-densities').flush({});
    httpMock.expectOne('/api/tax-tags').flush([]);
    httpMock.expectOne('/api/tax-sections').flush([]);
    httpMock
      .expectOne('/api/categories')
      .flush('boom', { status: 500, statusText: 'Server Error' });
    await settle();

    expect(root.querySelector('.status-text--error')?.textContent).toContain(
      'Could not load categories.',
    );
  });

  it('shows an error and leaves the tax column empty when the tax tags cannot be loaded', async () => {
    const unhandled: unknown[] = [];
    config.onUnhandledError = (cause: unknown): void => {
      unhandled.push(cause);
    };
    try {
      fixture.detectChanges();
      httpMock.expectOne('/api/tax-tags').flush('boom', { status: 500, statusText: 'err' });
      httpMock.expectOne('/api/tax-sections').flush([]);
      httpMock.expectOne('/api/accounts').flush([]);
      httpMock.expectOne('/api/categories').flush([categoryRow({ id: 1, name: 'Food' })]);
      httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
      httpMock.expectOne('/api/settings/table-densities').flush({});
      await settle();
    } finally {
      config.onUnhandledError = null;
    }

    expect(unhandled).toHaveLength(1);
    expect(root.querySelector('.status-text--error')?.textContent).toContain(
      'Could not load the tax sections.',
    );
    expect(cellText(rowByName('Food'), COL.taxSection)).toBe('');
  });

  it('shows the effective tax section: own, inherited, not relevant, or a dash', async () => {
    await load(
      [
        // `number` is the category's own optional number and plays no part in the tax section.
        categoryRow({ id: 1, name: 'Insurance', number: 'St-WK' }),
        categoryRow({ id: 2, name: 'Liability', parent_id: 1 }),
        categoryRow({ id: 3, name: 'Kasko', parent_id: 1 }),
        categoryRow({ id: 4, name: 'Food' }),
      ],
      {
        tags: [
          { category_id: 1, code: 'St-VA' },
          { category_id: 3, code: 'St-0' },
        ],
        sections: [
          {
            code: 'St-VA',
            name: 'Insurance and pension contributions',
            form: null,
            belongs: null,
            excludes: null,
            receipts: null,
            note: null,
          },
        ],
      },
    );

    const own: HTMLTableRowElement = rowByName('Insurance');
    expect(cellText(own, COL.taxSection).replace(/\s+/g, ' ')).toBe(
      'St-VA Insurance and pension contributions',
    );
    expect(own.querySelector('app-tax-code.tax-code--inherited')).toBeNull();

    const inherited: HTMLTableRowElement = rowByName('Liability');
    expect(inherited.querySelector('app-tax-code.tax-code--inherited')).not.toBeNull();
    expect(cellText(inherited, COL.taxSection)).toContain('inherited');

    expect(cellText(rowByName('Kasko'), COL.taxSection)).toBe('Not tax-relevant');
    expect(cellText(rowByName('Food'), COL.taxSection)).toBe('—');
  });

  it('offers Edit in the row menu, opening its dialog for that row', async () => {
    await load([categoryRow({ id: 1, name: 'Food' })]);
    const options: DataTableOptions<CategoryRow> = fixture.componentInstance['options'];
    if (!options.getContextMenuItems) throw new Error('getContextMenuItems is not set');
    const dialogs: CategoryDialogs = fixture.debugElement.injector.get(CategoryDialogs);
    const store: CategoriesStore = fixture.debugElement.injector.get(CategoriesStore);
    const openEdit: MockInstance<CategoryDialogs['openEdit']> = vi
      .spyOn(dialogs, 'openEdit')
      .mockImplementation(() => undefined);
    const row: CategoryRow = categoryRow({ id: 1, name: 'Food' });
    // The menu reads only `row`; the other params are not needed for this assertion.
    const params: DataTableContextMenuParams<CategoryRow> = {
      row,
      selectedRows: [],
    } as unknown as DataTableContextMenuParams<CategoryRow>;

    const items: readonly DataTableMenuItem[] = options.getContextMenuItems(params);

    expect(items.length).toBe(1);
    const [edit]: DataTableMenuItem[] = [...items];
    if (
      typeof edit === 'string' ||
      !('nameKey' in edit) ||
      edit.nameKey !== 'categories.menuEdit'
    ) {
      throw new Error('expected the Edit entry');
    }
    edit.action();
    expect(openEdit).toHaveBeenCalledWith(store, row);
  });

  it('shows the trace id of the latest failed tax request', async () => {
    const unhandled: unknown[] = [];
    config.onUnhandledError = (cause: unknown): void => {
      unhandled.push(cause);
    };
    try {
      fixture.detectChanges();
      httpMock.expectOne('/api/tax-tags').flush('boom', serverError(TRACE_ID_A));
      httpMock.expectOne('/api/tax-sections').flush('boom', serverError(TRACE_ID_B));
      httpMock.expectOne('/api/accounts').flush([]);
      httpMock.expectOne('/api/categories').flush([]);
      httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
      httpMock.expectOne('/api/settings/table-densities').flush({});
      await settle();
    } finally {
      config.onUnhandledError = null;
    }

    const text: string = root.querySelector('.status-text--error')?.textContent ?? '';
    expect(unhandled).toHaveLength(2);
    expect(text).toContain(TRACE_ID_B);
    expect(text).not.toContain(TRACE_ID_A);
  });
});
