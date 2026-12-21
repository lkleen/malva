import { registerLocaleData } from '@angular/common';
import { ChangeDetectionStrategy, Component, signal, computed } from '@angular/core';
import type { DebugElement } from '@angular/core';
import type { Mock } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import localeDe from '@angular/common/locales/de';
import { By } from '@angular/platform-browser';
import { ColumnFilter, ReorderableColumn, Table } from 'primeng/table';
import { DataTableComponent } from './data-table.component';
import type {
  DataTableColDef,
  DataTableExportSnapshot,
  DataTableOptions,
  DataTableVisibleColDef,
} from './data-table.model';
import { colDef, showDetailsOf } from './data-table.model';
import { DataTableCellDirective } from './data-table-cell.directive';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';

registerLocaleData(localeDe);

/** Toy row type for testing. */
interface ToyRow {
  readonly id: number;
  readonly name: string | null;
  readonly amount: number | null;
  readonly day: string;
  readonly tag: string;
}

/**
 * Helper to create test rows with defaults.
 */
function toyRow(overrides: Partial<ToyRow> = {}): ToyRow {
  return {
    id: 1,
    name: 'Test Item',
    amount: 100,
    day: '2026-01-15',
    tag: 'test',
    ...overrides,
  };
}

/**
 * Host component for testing the generic table.
 */
@Component({
  selector: 'app-test-data-table-host',
  template: `
    <app-data-table
      [value]="rows()"
      [columns]="columns()"
      [options]="options()"
      [externalFilter]="externalFilter()"
      [(selectedRowId)]="selectedId"
      [loading]="false"
    >
      <span appDataTableToolbar class="toolbar-probe">toolbar</span>
      <ng-template
        appDataTableCell="custom"
        let-row
        let-value="value"
        let-valueFormatted="valueFormatted"
      >
        <span class="custom-cell">{{ row.id }}|{{ value }}|{{ valueFormatted }}</span>
      </ng-template>
    </app-data-table>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DataTableCellDirective],
})
class TestHostComponent {
  readonly rows = signal<readonly ToyRow[]>([]);
  readonly columnsBase = computed<readonly DataTableColDef<ToyRow, unknown>[]>(() => [
    colDef<ToyRow, string | null>({
      colId: 'name',
      headerKey: 'transactions.colRecipient',
      valueGetter: (row: ToyRow): string | null => row.name,
    }),
    colDef<ToyRow, number | null>({
      colId: 'amount',
      headerKey: 'transactions.colAmount',
    }),
    colDef<ToyRow, string>({
      colId: 'day',
      headerKey: 'transactions.colDate',
      filter: 'date',
    }),
    colDef<ToyRow, string>({
      colId: 'tag',
      headerKey: 'transactions.colBookingType',
      valueGetter: (row: ToyRow): string => `lookup:${row.tag}`,
      sortable: false,
    }),
    colDef<ToyRow, string>({
      colId: 'nofilter',
      headerKey: 'table.filterSearch',
      filter: false,
      valueGetter: (row: ToyRow): string => `nf:${row.id}`,
    }),
    colDef<ToyRow, string>({
      colId: 'hideId',
      hide: true,
      filter: false,
      valueGetter: (row: ToyRow): string => String(row.id),
    }),
    colDef<ToyRow, string>({
      colId: 'custom',
      headerKey: 'table.searchPlaceholder',
      cellRenderer: 'custom',
      valueGetter: (row: ToyRow): string => `custom:${row.name ?? 'empty'}`,
    }),
  ]);
  readonly columns = signal<readonly DataTableColDef<ToyRow, unknown>[]>([]);
  readonly externalFilter = signal<((row: ToyRow) => boolean) | null>(null);
  readonly selectedId = signal<string | number | null>(null);
  readonly options = signal<DataTableOptions<ToyRow>>({
    getRowId: (row: ToyRow): number => row.id,
    emptyKey: 'transactions.empty',
  });

  constructor() {
    // Initialize columns from base computed
    this.columns.set(this.columnsBase());
  }
}

/** A tree of toy rows (1 > 2, 3) for the selection specs, with a two-way `selectedRowId`. */
@Component({
  selector: 'app-test-selection-tree-host',
  template: `
    <app-data-table
      [value]="rows"
      [columns]="columns"
      [options]="options"
      [(selectedRowId)]="selectedId"
    >
      <ng-template appDataTableCell="picker">
        <select aria-label="pick">
          <option>a</option>
        </select>
      </ng-template>
    </app-data-table>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DataTableCellDirective],
})
class SelectionTreeHostComponent {
  readonly rows: readonly (ToyRow & { readonly parentId: number | null })[] = [
    { ...toyRow({ id: 1, name: 'Parent' }), parentId: null },
    { ...toyRow({ id: 2, name: 'Child A' }), parentId: 1 },
    { ...toyRow({ id: 3, name: 'Child B' }), parentId: 1 },
  ];
  readonly columns: readonly DataTableColDef<ToyRow, unknown>[] = [
    colDef<ToyRow, string | null>({ colId: 'name', headerKey: 'transactions.colRecipient' }),
    colDef<ToyRow, null>({
      colId: 'pick',
      headerKey: 'transactions.colDate',
      valueGetter: () => null,
      cellRenderer: 'picker',
      filter: false,
    }),
  ];
  readonly options: DataTableOptions<ToyRow> = {
    getRowId: (row: ToyRow): number => row.id,
    emptyKey: 'transactions.empty',
    rowSelection: { mode: 'single' },
    treeData: {
      getParentId: (row: ToyRow): number | null =>
        (row as ToyRow & { readonly parentId: number | null }).parentId,
      groupColId: 'name',
    },
  } as DataTableOptions<ToyRow>;
  readonly selectedId = signal<string | number | null>(null);
}

describe('DataTableComponent', () => {
  let fixture: ComponentFixture<TestHostComponent>;
  let host: TestHostComponent;
  let root: HTMLElement;

  beforeEach(() => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      imports: [TestHostComponent],
      providers: [],
    });
    fixture = TestBed.createComponent(TestHostComponent);
    host = fixture.componentInstance;
    root = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  /**
   * Lets PrimeNG render what it was given.
   */
  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    await wait(50);
    fixture.detectChanges();
  }

  function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Helper to get body rows (excluding empty message which also has a row).
   */
  function bodyRows(): HTMLTableRowElement[] {
    return Array.from(root.querySelectorAll<HTMLTableRowElement>('tbody tr')).filter(
      (row) => !row.querySelector('td[colspan]'),
    );
  }

  /**
   * Helper to get cell text at column index.
   */
  function cellText(row: HTMLTableRowElement, colIndex: number): string {
    return row.children[colIndex]?.textContent?.trim() ?? '';
  }

  /**
   * Helper to get header label text (ignoring sort icon).
   */
  function headerLabel(th: Element): string {
    return Array.from(th.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? '')
      .join('')
      .trim();
  }

  /**
   * `ReorderableColumn` is a directive, not a component — `By.directive` still finds the `th`
   * elements it's attached to, but the instance itself comes from the element's injector, not
   * `componentInstance` (which is only populated for a component hosted at that element).
   */
  function reorderableColumnDirectives(): ReorderableColumn[] {
    return fixture.debugElement
      .queryAll(By.directive(ReorderableColumn))
      .map((debugEl) => debugEl.injector.get(ReorderableColumn));
  }

  it('1. renders headers from headerKey (translated text), hidden columns render no th/td', async () => {
    host.rows.set([toyRow()]);
    await settle();

    const headers: string[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    ).map(headerLabel);
    // hideId column should NOT be rendered; nofilter and custom columns should be
    expect(headers).toEqual([
      'Recipient',
      'Amount',
      'Date',
      'Booking type',
      'Search',
      'Search all columns…',
    ]);

    // Verify correct number of cells in body (6 visible columns)
    const bodyCells: HTMLCollection = bodyRows()[0]?.children;
    expect(bodyCells?.length).toBe(6);
  });

  it('2. renders a dash for null/blank values, and custom valueFormatter output', async () => {
    host.rows.set([toyRow({ name: null, amount: undefined })]);
    await settle();

    const row: HTMLTableRowElement = bodyRows()[0];
    expect(cellText(row, 0)).toBe('—');
    expect(cellText(row, 1)).toBe('—');
  });

  it('3. valueGetter feeds display, sorting, filter, and search', async () => {
    // Use name column with explicit valueGetter for testing
    host.rows.set([
      toyRow({ id: 1, name: 'zebra' }),
      toyRow({ id: 2, name: 'apple' }),
      toyRow({ id: 3, name: 'banana' }),
    ]);
    await settle();

    // Display: valueGetter result is shown
    expect(cellText(bodyRows()[0], 0)).toBe('zebra');
    expect(cellText(bodyRows()[1], 0)).toBe('apple');
    expect(cellText(bodyRows()[2], 0)).toBe('banana');

    // Sorting: click the name header to sort by valueGetter result
    const headers: HTMLElement[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    );
    const nameHeader: HTMLElement = headers[0];
    if (!nameHeader) throw new Error('name header not rendered');
    nameHeader.click();
    await settle();
    // Should sort alphabetically by valueGetter result: apple, banana, zebra
    const sortedNames: string[] = bodyRows().map((r) => cellText(r, 0));
    expect(sortedNames).toEqual(['apple', 'banana', 'zebra']);

    // Filtering: type into the name column's filter input (thead tr:nth-child(2))
    const filterCells: NodeListOf<HTMLElement> = root.querySelectorAll<HTMLElement>(
      'thead tr:nth-child(2) th',
    );
    const nameFilterCell: HTMLElement = filterCells[0];
    const filterInput: HTMLInputElement | null =
      nameFilterCell?.querySelector<HTMLInputElement>('input');
    if (!filterInput) throw new Error('name filter input not rendered');
    filterInput.value = 'app';
    filterInput.dispatchEvent(new Event('input'));
    await settle();
    // Should filter to only 'apple' (matches on valueGetter result)
    expect(bodyRows().length).toBe(1);
    expect(cellText(bodyRows()[0], 0)).toBe('apple');

    // Clear the column filter
    filterInput.value = '';
    filterInput.dispatchEvent(new Event('input'));
    await settle();

    // Search: the global filter should also work with valueGetter result
    const search: HTMLInputElement | null = root.querySelector<HTMLInputElement>('#filter-search');
    if (!search) throw new Error('search field not rendered');
    search.value = 'bana';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(bodyRows().length).toBe(1);
    expect(cellText(bodyRows()[0], 0)).toBe('banana');
  });

  it('4. custom comparator returning ascending result sorts correctly both directions', async () => {
    // Create rows with names of different lengths to test custom length-based comparator
    host.rows.set([
      toyRow({ id: 1, name: 'Charlie' }),
      toyRow({ id: 2, name: 'Alice' }),
      toyRow({ id: 3, name: 'Bob' }),
    ]);

    // Replace columns with custom comparator on name column (sorts by length)
    const customColumns: DataTableColDef<ToyRow, unknown>[] = [
      colDef<ToyRow, string | null>({
        colId: 'name',
        headerKey: 'transactions.colRecipient',
        comparator: (a: unknown, b: unknown): number => {
          const aLen: number = (a as string | null)?.length ?? 0;
          const bLen: number = (b as string | null)?.length ?? 0;
          return aLen < bLen ? -1 : aLen > bLen ? 1 : 0;
        },
      }),
      ...host.columnsBase().slice(1),
    ];
    host.columns.set(customColumns);
    await settle();

    // Click the name header to sort
    const headers: HTMLElement[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    );
    const nameHeader: HTMLElement = headers[0];
    if (!nameHeader) throw new Error('name header not rendered');
    nameHeader.click();
    await settle();

    // Should be sorted by length: Alice (5), Charlie (7), Bob (3) → Bob, Alice, Charlie
    const ids: string[] = bodyRows().map((r) => cellText(r, 0));
    expect(ids).toEqual(['Bob', 'Alice', 'Charlie']);

    // Click again to reverse (but custom comparator still returns ascending, so component applies -1 order)
    nameHeader.click();
    await settle();
    const idsReverse: string[] = bodyRows().map((r) => cellText(r, 0));
    expect(idsReverse).toEqual(['Charlie', 'Alice', 'Bob']);
  });

  it('5. filter: false renders no filter input; sortable: false renders no sort icon', async () => {
    host.rows.set([toyRow({ id: 1, tag: 'a' }), toyRow({ id: 2, tag: 'b' })]);
    await settle();

    const filterCells: NodeListOf<HTMLElement> = root.querySelectorAll<HTMLElement>(
      'thead tr:nth-child(2) th',
    );
    const headers: HTMLElement[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    );

    // filter: false column (nofilter, index 4) should have NO filter input
    const nofilterCell: HTMLElement = filterCells[4];
    expect(nofilterCell?.querySelector('p-columnFilter')).toBeNull();

    // sortable: false column (tag, index 3) should have NO sort icon and clicking should not reorder
    const tagFilterCell: HTMLElement = filterCells[3];
    expect(tagFilterCell?.querySelector('p-columnFilter')).toBeTruthy();

    const tagHeader: HTMLElement = headers[3];
    expect(tagHeader?.querySelector('p-sortIcon')).toBeNull();

    // Verify clicking tag header does not sort
    const originalOrder: string[] = bodyRows().map((r) => cellText(r, 3));
    tagHeader?.click();
    await settle();
    const afterClick: string[] = bodyRows().map((r) => cellText(r, 3));
    expect(afterClick).toEqual(originalOrder);
  });

  it('6. date filter parses ISO strings and actually filters by the chosen day', async () => {
    const rawRows: ToyRow[] = [
      toyRow({ day: '2026-01-15' }),
      toyRow({ id: 2, day: '2026-02-15' }),
      toyRow({ id: 3, day: '2026-03-15' }),
    ];
    host.rows.set(rawRows);
    await settle();

    // Verify all rows render (date filter doesn't break on ISO strings)
    expect(bodyRows().length).toBe(3);

    // Call filter via the table API: the column-accessor proxy's filterValueGetter must have
    // turned the 'day' column's raw ISO string into a Date before PrimeNG's 'dateIs' match mode
    // (which calls .toDateString() on both sides) ever sees it.
    const tableDebug: DebugElement = fixture.debugElement.query(By.directive(Table));
    if (!tableDebug) throw new Error('table not found');
    const tableComponent: Table<ToyRow> = tableDebug.componentInstance as Table<ToyRow>;

    tableComponent.filter(new Date(2026, 1, 15), 'day', 'dateIs');
    // Table.filter() only applies the filter after `filterDelay` (default 300ms), via a timeout.
    await wait(350);
    await settle();

    const filteredRows: HTMLTableRowElement[] = bodyRows();
    expect(filteredRows.length).toBe(1);
    expect(cellText(filteredRows[0], 2)).toBe('2026-02-15');

    // Verify raw rows still hold ISO strings (not Date objects written by filtering) — the
    // column-accessor proxy must stay read-only.
    expect(rawRows[0].day).toBe('2026-01-15');
    expect(rawRows[1].day).toBe('2026-02-15');
    expect(rawRows[2].day).toBe('2026-03-15');
  });

  it('7. custom quickFilter.matcher is used by search; quickFilter: false renders no search input', async () => {
    host.rows.set([
      toyRow({ id: 1, name: 'apple' }),
      toyRow({ id: 2, name: 'apply' }),
      toyRow({ id: 3, name: 'banana' }),
    ]);
    await settle();

    // Part (a): test that search box exists and uses containsMatcher by default
    const search: HTMLInputElement | null = root.querySelector<HTMLInputElement>('#filter-search');
    expect(search).toBeTruthy();

    // Default containsMatcher does substring matching (accent-insensitive)
    if (search) {
      search.value = 'app';
      search.dispatchEvent(new Event('input'));
      await settle();
      expect(bodyRows().length).toBe(2); // matches 'apple' and 'apply'

      search.value = 'bana';
      search.dispatchEvent(new Event('input'));
      await settle();
      expect(bodyRows().length).toBe(1); // matches 'banana'
    }

    // Part (b): a custom quickFilter.matcher replaces the default containsMatcher entirely.
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      quickFilter: {
        matcher: (text: string, query: string): boolean => text.startsWith(query),
      },
    });
    await settle();

    const searchWithCustomMatcher: HTMLInputElement | null =
      root.querySelector<HTMLInputElement>('#filter-search');
    if (!searchWithCustomMatcher) throw new Error('search field not rendered');

    // 'pple' is a substring of both 'apple' and 'apply' — the default containsMatcher would match
    // it (as proven in part (a) above), but the prefix matcher must reject both.
    searchWithCustomMatcher.value = 'pple';
    searchWithCustomMatcher.dispatchEvent(new Event('input'));
    await settle();
    expect(bodyRows().length).toBe(0);

    // 'app' is a genuine prefix of both 'apple' and 'apply'.
    searchWithCustomMatcher.value = 'app';
    searchWithCustomMatcher.dispatchEvent(new Event('input'));
    await settle();
    expect(bodyRows().length).toBe(2);
  });

  it('7b. quickFilter: false renders no search input', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      quickFilter: false,
    });
    await settle();

    const search: HTMLInputElement | null = root.querySelector<HTMLInputElement>('#filter-search');
    expect(search).toBeNull();
  });

  it('8. pagination: false renders no paginator and shows all rows', async () => {
    // Create 50 rows
    const manyRows: ToyRow[] = Array.from({ length: 50 }, (_, i) =>
      toyRow({ id: i + 1, name: `Item ${i + 1}` }),
    );
    host.rows.set(manyRows);

    // Replace options to disable pagination
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      pagination: false,
    });
    await settle();

    // No paginator should render
    const paginator: Element | null = root.querySelector('.p-paginator');
    expect(paginator).toBeNull();

    // All 50 rows should be visible
    expect(bodyRows().length).toBe(50);
  });

  it('9. in-place row mutation + refresh() shows new value, stays on page, no extra row properties', async () => {
    // Create rows and set up pagination with pageSize 2
    const rows: ToyRow[] = Array.from({ length: 5 }, (_, i) =>
      toyRow({ id: i + 1, name: `Item ${i + 1}` }),
    );
    host.rows.set(rows);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      pagination: { pageSize: 2, pageSizes: [2] },
    });
    await settle();

    // Verify original row keys
    const originalRow: Record<string, unknown> = rows[0] as unknown as Record<string, unknown>;
    const originalKeys: string[] = Object.keys(originalRow).sort();

    // Go to page 2 (rows 3-4)
    const nextButton: HTMLButtonElement | null =
      root.querySelector<HTMLButtonElement>('.p-paginator-next');
    if (!nextButton) throw new Error('paginator next button not rendered');
    nextButton.click();
    await settle();

    // Verify we're on page 2 (shows Item 3, Item 4)
    expect(bodyRows().length).toBe(2);
    expect(cellText(bodyRows()[0], 0)).toBe('Item 3');

    // Mutate a row on page 2 (row with id 3)
    const mutableRow: Record<string, unknown> = rows[2] as unknown as Record<string, unknown>;
    mutableRow['name'] = 'Updated Item 3';

    // Get the DataTableComponent and call refresh
    const tableDebug: DebugElement = fixture.debugElement.query(By.directive(DataTableComponent));
    if (!tableDebug) throw new Error('data-table not found');
    const tableComponent: DataTableComponent<ToyRow> =
      tableDebug.componentInstance as DataTableComponent<ToyRow>;
    tableComponent.refresh();
    await settle();

    // Should still show page 2 with updated value
    expect(bodyRows().length).toBe(2);
    expect(cellText(bodyRows()[0], 0)).toBe('Updated Item 3');

    // Row should not have gained extra properties
    const afterKeys: string[] = Object.keys(mutableRow).sort();
    expect(afterKeys).toEqual(originalKeys);

    // Now test with a filter active
    const search: HTMLInputElement | null = root.querySelector<HTMLInputElement>('#filter-search');
    if (!search) throw new Error('search not rendered');

    // Filter to show only items containing 'Item 1' or 'Item 2' (just Items 1, 2 on page 1)
    search.value = 'Item 1';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(bodyRows().length).toBeGreaterThan(0);

    // Mutate a filtered row
    const filteredRow: Record<string, unknown> = rows[0] as unknown as Record<string, unknown>;
    filteredRow['name'] = 'Updated Item 1';
    tableComponent.refresh();
    await settle();

    // Value should update (first row should now show updated name)
    expect(cellText(bodyRows()[0], 0)).toBe('Updated Item 1');
  });

  it('10. cellRenderer template receives raw row, value, and valueFormatted', async () => {
    const rawRow: ToyRow = toyRow({ name: 'TestName', id: 99 });
    host.rows.set([rawRow]);
    await settle();

    // Should have a custom cell renderer with context showing row.id|value|valueFormatted
    const customCell: HTMLElement | null = root.querySelector<HTMLElement>('.custom-cell');
    expect(customCell).toBeTruthy();
    // Template renders: {{ row.id }}|{{ value }}|{{ valueFormatted }}
    // valueGetter for custom col: `custom:${row.name ?? 'empty'}`
    // valueFormatter default: dashFormatter
    const expectedText: string = `99|custom:TestName|custom:TestName`;
    expect(customCell?.textContent).toBe(expectedText);

    // Verify row parameter is the raw row object (by checking row.id value matches)
    expect(customCell?.textContent).toContain('99');

    // Verify it's in the last visible column
    const lastCell: Element | null = bodyRows()[0].querySelector('td:last-child');
    expect(lastCell?.querySelector('.custom-cell')).toBeTruthy();

    // Now test that an unknown cellRenderer throws
    const badCols: DataTableColDef<ToyRow, unknown>[] =
      host.columns() as unknown as DataTableColDef<ToyRow, unknown>[];
    const badColDef: DataTableColDef<ToyRow, unknown> = colDef<ToyRow, string>({
      colId: 'badRenderer',
      headerKey: 'table.filterSearch',
      cellRenderer: 'nonexistent',
      valueGetter: (): string => 'value',
    });

    // Replace columns to include the bad renderer
    host.columns.set([...badCols, badColDef] as readonly DataTableColDef<ToyRow, unknown>[]);
    host.rows.set([toyRow()]);

    // detectChanges should throw when the template tries to resolve the missing renderer
    expect(() => {
      fixture.detectChanges();
    }).toThrow();
  });

  it('11. default: p-datatable has p-datatable-resizable class, no p-datatable-resizable-fit, headers have resizers', async () => {
    host.rows.set([toyRow()]);
    await settle();

    const pTable: HTMLElement | null = root.querySelector<HTMLElement>('p-table');
    expect(pTable).toBeTruthy();

    // Should have resizable class but not resizable-fit
    expect(pTable?.classList.contains('p-datatable-resizable')).toBe(true);
    expect(pTable?.classList.contains('p-datatable-resizable-fit')).toBe(false);

    // First-row headers should have the resizer span
    const headerThs: HTMLElement[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    );
    expect(headerThs.length).toBeGreaterThan(0);

    // Each header th should contain a .p-datatable-column-resizer span (created by PrimeNG)
    for (const th of headerThs) {
      const resizer: HTMLElement | null = th.querySelector<HTMLElement>(
        '.p-datatable-column-resizer',
      );
      expect(resizer).toBeTruthy();
    }
  });

  it('12. columnResize: { mode: "fit" } adds p-datatable-resizable-fit class', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      columnResize: { mode: 'fit' },
    });
    await settle();

    const pTable: HTMLElement | null = root.querySelector<HTMLElement>('p-table');
    expect(pTable?.classList.contains('p-datatable-resizable')).toBe(true);
    expect(pTable?.classList.contains('p-datatable-resizable-fit')).toBe(true);
  });

  it('13. columnResize: false removes resizable classes and resizer spans', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      columnResize: false,
    });
    await settle();

    const pTable: HTMLElement | null = root.querySelector<HTMLElement>('p-table');
    expect(pTable?.classList.contains('p-datatable-resizable')).toBe(false);
    expect(pTable?.classList.contains('p-datatable-resizable-fit')).toBe(false);

    // No resizer spans should exist
    const resizers: NodeListOf<HTMLElement> = root.querySelectorAll<HTMLElement>(
      '.p-datatable-column-resizer',
    );
    expect(resizers.length).toBe(0);
  });

  it('14. a column with resizable: false has no resizer, while others do', async () => {
    host.rows.set([toyRow()]);

    // Create columns with the "name" column marked as not resizable
    const customColumns: DataTableColDef<ToyRow, unknown>[] = [
      colDef<ToyRow, string | null>({
        colId: 'name',
        headerKey: 'transactions.colRecipient',
        valueGetter: (row: ToyRow): string | null => row.name,
        resizable: false, // Not resizable
      }),
      colDef<ToyRow, number | null>({
        colId: 'amount',
        headerKey: 'transactions.colAmount',
        resizable: true, // Explicitly resizable
      }),
      ...host.columnsBase().slice(2),
    ];
    host.columns.set(customColumns);
    await settle();

    const headerThs: HTMLElement[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    );

    // First th (name column) should NOT have a resizer
    const nameThResizer: HTMLElement | null = headerThs[0]?.querySelector<HTMLElement>(
      '.p-datatable-column-resizer',
    );
    expect(nameThResizer).toBeNull();

    // Second th (amount column) should have a resizer
    const amountThResizer: HTMLElement | null = headerThs[1]?.querySelector<HTMLElement>(
      '.p-datatable-column-resizer',
    );
    expect(amountThResizer).toBeTruthy();
  });

  it('15. fitGridWidth with columnLimits sets inline min-width on header ths', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      autoSizeStrategy: {
        type: 'fitGridWidth',
        defaultMinWidth: 80,
        columnLimits: [{ colId: 'amount', minWidth: 120 }],
      },
    });
    await settle();

    const headerThs: HTMLElement[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    );

    // amount column (index 1) has its own limit; name column (index 0) falls back to defaultMinWidth
    expect(headerThs[1]?.style.minWidth).toBe('120px');
    expect(headerThs[0]?.style.minWidth).toBe('80px');

    // The filter row carries no limits of its own — PrimeNG's nth-child rules size it with row 1.
    const filterThs: HTMLElement[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:nth-child(2) th'),
    );
    expect(filterThs.length).toBeGreaterThan(0);
    expect(filterThs.every((th: HTMLElement): boolean => th.style.minWidth === '')).toBe(true);
  });

  it('16b. a hidden column in columnLimits throws, since it renders no header cell', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      autoSizeStrategy: {
        type: 'fitGridWidth',
        columnLimits: [{ colId: 'hideId', minWidth: 100 }],
      },
    });

    expect(() => {
      fixture.detectChanges();
    }).toThrow(/unknown column.*hideId/i);
  });

  it('16. unknown colId in columnLimits throws error with "unknown column"', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      autoSizeStrategy: {
        type: 'fitGridWidth',
        columnLimits: [{ colId: 'nonexistent', minWidth: 100 }],
      },
    });

    // Should throw when trying to compute columnLimits
    expect(() => {
      fixture.detectChanges();
    }).toThrow(/unknown column.*nonexistent/i);
  });

  it('17. fitProvidedWidth sets inline width on the inner table', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      autoSizeStrategy: {
        type: 'fitProvidedWidth',
        width: 900,
      },
    });
    await settle();

    // Find the inner table element (PrimeNG renders it within p-table)
    const innerTable: HTMLTableElement | null = root.querySelector<HTMLTableElement>(
      '.p-datatable-table, [data-pc-section="table"]',
    );
    expect(innerTable).toBeTruthy();
    expect(innerTable?.style.width).toBe('900px');
  });

  it('18. fitCellContents sets width max-content on table and adds data-table--fit-contents class', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      autoSizeStrategy: {
        type: 'fitCellContents',
      },
    });
    await settle();

    const pTable: HTMLElement | null = root.querySelector<HTMLElement>('p-table');
    expect(pTable?.classList.contains('data-table--fit-contents')).toBe(true);

    // Find the inner table element
    const innerTable: HTMLTableElement | null = root.querySelector<HTMLTableElement>(
      '.p-datatable-table, [data-pc-section="table"]',
    );
    expect(innerTable?.style.width).toBe('max-content');
  });

  it('19. minWidth combines with fitCellContents (both min-width and width max-content)', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      minWidth: '50rem',
      autoSizeStrategy: {
        type: 'fitCellContents',
      },
    });
    await settle();

    const pTable: HTMLElement | null = root.querySelector<HTMLElement>('p-table');
    expect(pTable?.classList.contains('data-table--fit-contents')).toBe(true);

    // Find the inner table element
    const innerTable: HTMLTableElement | null = root.querySelector<HTMLTableElement>(
      '.p-datatable-table, [data-pc-section="table"]',
    );
    expect(innerTable?.style.width).toBe('max-content');
    expect(innerTable?.style.minWidth).toBe('50rem');
  });

  it('20. default: reorderableColumns is on and headers carry an enabled pReorderableColumn; onColReorder moves header, filter and body cells together', async () => {
    host.rows.set([toyRow({ id: 1, name: 'Row1' })]);
    await settle();

    const tableDebug: DebugElement = fixture.debugElement.query(By.directive(Table));
    if (!tableDebug) throw new Error('table not found');
    const tableComponent: Table<ToyRow> = tableDebug.componentInstance as Table<ToyRow>;
    expect(tableComponent.reorderableColumns).toBe(true);

    const reorderDirectivesBefore: ReorderableColumn[] = reorderableColumnDirectives();
    expect(reorderDirectivesBefore.length).toBeGreaterThan(0);
    expect(
      reorderDirectivesBefore.every((directive) => !directive.pReorderableColumnDisabled),
    ).toBe(true);

    // Columns start as name, amount, day, tag, nofilter, custom (hideId is hidden). Moving index 0
    // to index 2 — the same `splice(to, 0, splice(from, 1)[0])` semantics PrimeNG's own
    // `ObjectUtils.reorderArray` uses — lands on amount, day, name, tag, nofilter, custom.
    tableComponent.onColReorder.emit({ dragIndex: 0, dropIndex: 2 });
    await settle();

    const headers: string[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    ).map(headerLabel);
    expect(headers).toEqual([
      'Amount',
      'Date',
      'Recipient',
      'Booking type',
      'Search',
      'Search all columns…',
    ]);

    // Filter row follows the same order (nofilter renders no p-columnFilter at all).
    const filterFields: (string | undefined)[] = fixture.debugElement
      .queryAll(By.directive(ColumnFilter))
      .map((debugEl) => (debugEl.componentInstance as ColumnFilter).field);
    expect(filterFields).toEqual(['amount', 'day', 'name', 'tag', 'custom']);

    // Body cells follow too: 'Row1' (the name column's value) is now the third cell.
    expect(cellText(bodyRows()[0], 2)).toBe('Row1');
  });

  it('21. visibleColumns order resets to a new columns array own order when one is set', async () => {
    host.rows.set([toyRow()]);
    await settle();

    const tableDebug: DebugElement = fixture.debugElement.query(By.directive(Table));
    if (!tableDebug) throw new Error('table not found');
    const tableComponent: Table<ToyRow> = tableDebug.componentInstance as Table<ToyRow>;
    tableComponent.onColReorder.emit({ dragIndex: 0, dropIndex: 2 });
    await settle();

    const firstHeader: HTMLElement =
      root.querySelectorAll<HTMLElement>('thead tr:first-child th')[0];
    if (!firstHeader) throw new Error('header not rendered');
    expect(headerLabel(firstHeader)).toBe('Amount');

    // A fresh array reference (not the cached `columnsBase()` one already applied) — a
    // `linkedSignal` only resets when its source signal's *value* actually changes.
    host.columns.set([...host.columnsBase()]);
    await settle();

    const headers: string[] = Array.from(
      root.querySelectorAll<HTMLElement>('thead tr:first-child th'),
    ).map(headerLabel);
    expect(headers).toEqual([
      'Recipient',
      'Amount',
      'Date',
      'Booking type',
      'Search',
      'Search all columns…',
    ]);
  });

  it('22. columnReorder: false disables reorderableColumns on p-table and pReorderableColumn on every header', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      columnReorder: false,
    });
    await settle();

    const tableDebug: DebugElement = fixture.debugElement.query(By.directive(Table));
    if (!tableDebug) throw new Error('table not found');
    const tableComponent: Table<ToyRow> = tableDebug.componentInstance as Table<ToyRow>;
    expect(tableComponent.reorderableColumns).toBe(false);

    const reorderDirectives: ReorderableColumn[] = reorderableColumnDirectives();
    expect(reorderDirectives.length).toBeGreaterThan(0);
    expect(reorderDirectives.every((directive) => directive.pReorderableColumnDisabled)).toBe(true);
  });

  it('23. onColReorder throws on an out-of-range index', async () => {
    host.rows.set([toyRow()]);
    await settle();

    // Not `tableComponent.onColReorder.emit(...)` here: Angular's compiled template listener
    // (`executeListenerWithErrorHandling` in `@angular/core`) catches whatever a `(onColReorder)`
    // handler throws and routes it to `handleUncaughtError` instead of letting it propagate back
    // to `emit()`'s caller — verified empirically (the test failed synchronously with no thrown
    // error, while Vitest separately reported the same error as an unhandled exception). Calling
    // the component's own `onColReorder` directly, bypassing that wrapper, is the only way to
    // observe the synchronous throw this test asserts.
    const dataTableDebug: DebugElement = fixture.debugElement.query(
      By.directive(DataTableComponent),
    );
    if (!dataTableDebug) throw new Error('data-table not found');
    const dataTableComponent: {
      onColReorder: (event: { dragIndex: number; dropIndex: number }) => void;
    } = dataTableDebug.componentInstance as unknown as {
      onColReorder: (event: { dragIndex: number; dropIndex: number }) => void;
    };

    expect(() => {
      dataTableComponent.onColReorder({ dragIndex: 0, dropIndex: 99 });
    }).toThrow(/index out of range/i);
  });

  it('24. pressing a header cell itself makes it draggable; pressing its resize handle does not', async () => {
    host.rows.set([toyRow()]);
    await settle();

    // PrimeNG alone leaves a press on the `th` itself non-draggable, because its resizer check
    // searches the pressed element's descendants — see `onHeaderMouseDown`.
    const th: HTMLElement | null = root.querySelector<HTMLElement>('thead tr:first-child th');
    if (!th) throw new Error('header not rendered');
    th.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(th.draggable).toBe(true);

    const resizer: HTMLElement | null = th.querySelector<HTMLElement>(
      '[data-pc-column-resizer="true"]',
    );
    if (!resizer) throw new Error('resizer not rendered');
    resizer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(th.draggable).toBe(false);
  });

  it('25. externalFilter hides non-matching rows, updates on change, and null shows all', async () => {
    host.rows.set([
      toyRow({ id: 1, name: 'Alpha', tag: 'a' }),
      toyRow({ id: 2, name: 'Beta', tag: 'b' }),
      toyRow({ id: 3, name: 'Gamma', tag: 'a' }),
    ]);
    host.externalFilter.set((row: ToyRow): boolean => row.tag === 'a');
    await settle();
    expect(bodyRows().map((row) => cellText(row, 0))).toEqual(['Alpha', 'Gamma']);

    host.externalFilter.set((row: ToyRow): boolean => row.tag === 'b');
    await settle();
    expect(bodyRows().map((row) => cellText(row, 0))).toEqual(['Beta']);

    host.externalFilter.set(null);
    await settle();
    expect(bodyRows().length).toBe(3);
  });

  it('26. projected [appDataTableToolbar] content renders inside the filters form', async () => {
    await settle();
    const probe: HTMLElement | null = root.querySelector<HTMLElement>(
      'form.filters .toolbar-probe',
    );
    expect(probe?.textContent).toBe('toolbar');
  });

  it('27. a filter change resets to page 1; in-place mutation + refresh() keeps the page', async () => {
    const rows: ToyRow[] = Array.from({ length: 8 }, (_, i) =>
      toyRow({ id: i + 1, name: `Item ${i + 1}`, tag: 'a' }),
    );
    host.rows.set(rows);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      pagination: { pageSize: 2, pageSizes: [2] },
    });
    host.externalFilter.set((row: ToyRow): boolean => row.id <= 6);
    await settle();

    const nextButton: HTMLButtonElement | null =
      root.querySelector<HTMLButtonElement>('.p-paginator-next');
    if (!nextButton) throw new Error('paginator next button not rendered');
    nextButton.click();
    await settle();
    expect(cellText(bodyRows()[0], 0)).toBe('Item 3');

    // In-place mutation of a field the (unchanged) filter does not read: the page is kept.
    (rows[2] as { name: string | null }).name = 'Updated Item 3';
    const tableDebug: DebugElement = fixture.debugElement.query(By.directive(DataTableComponent));
    (tableDebug.componentInstance as DataTableComponent<ToyRow>).refresh();
    await settle();
    expect(cellText(bodyRows()[0], 0)).toBe('Updated Item 3');

    // A new filter is a new result set: back to page 1.
    host.externalFilter.set((row: ToyRow): boolean => row.id <= 5);
    await settle();
    expect(cellText(bodyRows()[0], 0)).toBe('Item 1');
  });

  it('28. default: p-table has p-datatable-hoverable class', async () => {
    host.rows.set([toyRow()]);
    await settle();

    const pTable: HTMLElement | null = root.querySelector<HTMLElement>('p-table');
    expect(pTable?.classList.contains('p-datatable-hoverable')).toBe(true);
  });

  it('29. rowHover: false removes p-datatable-hoverable class', async () => {
    host.rows.set([toyRow()]);
    host.options.set({
      getRowId: (row: ToyRow): number => row.id,
      emptyKey: 'transactions.empty',
      rowHover: false,
    });
    await settle();

    const pTable: HTMLElement | null = root.querySelector<HTMLElement>('p-table');
    expect(pTable?.classList.contains('p-datatable-hoverable')).toBe(false);
  });
  describe('row context menu', () => {
    function overlayText(selector: string): HTMLElement[] {
      return Array.from(document.querySelectorAll<HTMLElement>(selector));
    }

    function rightClick(cell: Element): MouseEvent {
      const event: MouseEvent = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 10,
        clientY: 10,
      });
      cell.dispatchEvent(event);
      return event;
    }

    afterEach(() => {
      document.querySelectorAll('.cdk-overlay-container').forEach((el) => (el.innerHTML = ''));
    });

    it('30. without getContextMenuItems the native menu is left alone', async () => {
      host.rows.set([toyRow()]);
      await settle();

      const event: MouseEvent = rightClick(bodyRows()[0].children[0]);
      await settle();

      expect(event.defaultPrevented).toBe(false);
      expect(overlayText('.data-table-menu').length).toBe(0);
    });

    it('31. opens the menu with params, separator, and runs a custom action', async () => {
      const action: Mock<() => void> = vi.fn();
      const seen: { row: ToyRow; colId: string; value: unknown }[] = [];
      host.rows.set([toyRow({ id: 7, name: 'Seven' })]);
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        getContextMenuItems: (params) => {
          seen.push({ row: params.row, colId: params.column.colId, value: params.value });
          return [{ nameKey: 'table.expandAll', action }, 'separator', 'showDetails'];
        },
      });
      await settle();

      rightClick(bodyRows()[0].children[0]);
      await settle();

      expect(seen[0].row.id).toBe(7);
      expect(seen[0].colId).toBe('name');
      expect(seen[0].value).toBe('Seven');
      expect(overlayText('[cdkMenuItem]').map((el) => el.textContent?.trim())).toEqual([
        'Expand all',
        'View',
      ]);
      expect(overlayText('hr[role="separator"]').length).toBe(1);

      overlayText('[cdkMenuItem]')[0].click();
      await settle();
      expect(action).toHaveBeenCalledTimes(1);
      expect(overlayText('.data-table-menu').length).toBe(0);
    });

    it('31b. an entry with a tooltipKey gets it as title and aria-description', async () => {
      host.rows.set([toyRow()]);
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        getContextMenuItems: () => [
          {
            nameKey: 'table.expandAll',
            action: vi.fn(),
            tooltipKey: 'transactions.menuAssignTooltip',
          },
          { nameKey: 'table.collapseAll', action: vi.fn() },
        ],
      });
      await settle();

      rightClick(bodyRows()[0].children[0]);
      await settle();

      const [withTip, withoutTip] = overlayText('[cdkMenuItem]');
      const tip: string = 'Assign this transaction to a category, or remove its category';
      expect(withTip.getAttribute('title')).toBe(tip);
      expect(withTip.getAttribute('aria-description')).toBe(tip);
      expect(withoutTip.hasAttribute('title')).toBe(false);
      expect(withoutTip.hasAttribute('aria-description')).toBe(false);
    });

    it('32. showDetails lists every visible column with its rendered cell and closes', async () => {
      host.rows.set([toyRow({ name: 'Detail Name' })]);
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        getContextMenuItems: () => ['showDetails'],
      });
      await settle();

      rightClick(bodyRows()[0].children[0]);
      await settle();
      overlayText('[cdkMenuItem]')[0].click();
      await settle();

      const labels: string[] = overlayText('.data-table-details__label').map(
        (el) => el.textContent?.trim() ?? '',
      );
      expect(labels.length).toBe(6);
      expect(overlayText('.data-table-details__value')[0].textContent?.trim()).toBe('Detail Name');
      expect(overlayText('.custom-cell')[0].textContent).toContain('custom:Detail Name');

      overlayText('.data-table-details__close')[0].click();
      await settle();
      expect(overlayText('app-data-table-row-details').length).toBe(0);
    });

    it('34. tree mode: a tree row opens the menu with the raw row and clicked column', async () => {
      const seen: { id: number; colId: string }[] = [];
      host.rows.set([toyRow({ id: 3, name: 'Leaf' })]);
      host.columns.set(host.columnsBase().filter((c) => ['name', 'amount'].includes(c.colId)));
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        treeData: { getParentId: (): null => null, groupColId: 'name' },
        getContextMenuItems: (params) => {
          seen.push({ id: params.row.id, colId: params.column.colId });
          return ['showDetails'];
        },
      });
      await settle();

      rightClick(bodyRows()[0].children[1]);
      await settle();

      expect(seen).toEqual([{ id: 3, colId: 'amount' }]);
      expect(overlayText('[cdkMenuItem]').map((el) => el.textContent?.trim())).toEqual(['View']);
    });

    it('33. destroying the table closes an open details dialog', async () => {
      host.rows.set([toyRow()]);
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        getContextMenuItems: () => ['showDetails'],
      });
      await settle();
      rightClick(bodyRows()[0].children[0]);
      await settle();
      overlayText('[cdkMenuItem]')[0].click();
      await settle();
      expect(overlayText('app-data-table-row-details').length).toBe(1);

      fixture.destroy();
      expect(overlayText('app-data-table-row-details').length).toBe(0);
    });

    it('35. an empty item list for a cell leaves the native menu alone', async () => {
      host.rows.set([toyRow()]);
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        getContextMenuItems: () => [],
      });
      await settle();

      const event: MouseEvent = rightClick(bodyRows()[0].children[0]);
      await settle();

      expect(event.defaultPrevented).toBe(false);
      expect(overlayText('.data-table-menu').length).toBe(0);
    });

    it('36. showDetailsOf lists the given columns of the given record', async () => {
      interface Other {
        readonly label: string;
        readonly secret: string;
      }
      const otherColumns: DataTableColDef<Other>[] = [
        { colId: 'label', headerKey: 'transactions.colRecipient' },
        { colId: 'secret', hide: true },
      ];
      host.rows.set([toyRow({ name: 'Clicked' })]);
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        getContextMenuItems: () => [
          showDetailsOf<Other>(otherColumns, { label: 'Other record', secret: 'x' }),
        ],
      });
      await settle();

      rightClick(bodyRows()[0].children[0]);
      await settle();
      overlayText('[cdkMenuItem]')[0].click();
      await settle();

      expect(overlayText('.data-table-details__label').map((el) => el.textContent?.trim())).toEqual(
        ['Recipient'],
      );
      expect(overlayText('.data-table-details__value')[0].textContent?.trim()).toBe('Other record');
    });
  });
  describe('row selection', () => {
    const FLAT_SELECTED: string = 'p-datatable-row-selected';

    function selectedIds(selector: string): string[] {
      return Array.from(root.querySelectorAll<HTMLElement>(`tbody tr.${selector}`)).map(
        (row) => row.textContent?.trim() ?? '',
      );
    }

    async function flatTable(): Promise<void> {
      host.rows.set([toyRow({ id: 1, name: 'One' }), toyRow({ id: 2, name: 'Two' })]);
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        rowSelection: { mode: 'single' },
        pagination: false,
      });
      await settle();
    }

    it('is off by default: rows are not selectable and a click selects nothing', async () => {
      host.rows.set([toyRow({ id: 1, name: 'One' })]);
      await settle();

      expect(root.querySelector('tbody tr.p-datatable-selectable-row')).toBeNull();
      bodyRows()[0].click();
      await settle();

      expect(host.selectedId()).toBeNull();
      expect(root.querySelector(`tbody tr.${FLAT_SELECTED}`)).toBeNull();
    });

    it('flat: highlights the initial selectedRowId and follows later changes', async () => {
      host.selectedId.set(2);
      await flatTable();

      expect(selectedIds(FLAT_SELECTED)).toHaveLength(1);
      expect(selectedIds(FLAT_SELECTED)[0]).toContain('Two');

      host.selectedId.set(1);
      await settle();

      expect(selectedIds(FLAT_SELECTED)).toHaveLength(1);
      expect(selectedIds(FLAT_SELECTED)[0]).toContain('One');
    });

    it('flat: a click sets selectedRowId; clicking the selected row again keeps it', async () => {
      await flatTable();

      bodyRows()[1].click();
      await settle();
      expect(host.selectedId()).toBe(2);
      expect(selectedIds(FLAT_SELECTED)[0]).toContain('Two');

      bodyRows()[1].click();
      await settle();
      expect(host.selectedId()).toBe(2);
      expect(selectedIds(FLAT_SELECTED)).toHaveLength(1);

      // The swallowed re-click must not leave PrimeNG deaf to the next external change.
      host.selectedId.set(1);
      await settle();
      expect(selectedIds(FLAT_SELECTED)).toHaveLength(1);
      expect(selectedIds(FLAT_SELECTED)[0]).toContain('One');
    });

    describe('tree', () => {
      let treeFixture: ComponentFixture<SelectionTreeHostComponent>;
      let treeRoot: HTMLElement;

      beforeEach(() => {
        treeFixture = TestBed.createComponent(SelectionTreeHostComponent);
        treeRoot = treeFixture.nativeElement as HTMLElement;
      });

      afterEach(() => treeFixture.destroy());

      async function treeSettle(): Promise<void> {
        treeFixture.detectChanges();
        await treeFixture.whenStable();
        await wait(50);
        treeFixture.detectChanges();
      }

      function treeSelected(): string[] {
        return Array.from(
          treeRoot.querySelectorAll<HTMLElement>('tbody tr.p-treetable-row-selected'),
        ).map((row) => row.textContent?.trim() ?? '');
      }

      function treeRows(): HTMLTableRowElement[] {
        return Array.from(treeRoot.querySelectorAll<HTMLTableRowElement>('tbody tr'));
      }

      it('highlights the initial selectedRowId, a click sets it and a re-click keeps it', async () => {
        treeFixture.componentInstance.selectedId.set(3);
        await treeSettle();
        expect(treeSelected()).toHaveLength(1);
        expect(treeSelected()[0]).toContain('Child B');

        treeRows()[1].click();
        await treeSettle();
        expect(treeFixture.componentInstance.selectedId()).toBe(2);
        expect(treeSelected()[0]).toContain('Child A');

        treeRows()[1].click();
        await treeSettle();
        expect(treeFixture.componentInstance.selectedId()).toBe(2);
        expect(treeSelected()).toHaveLength(1);

        treeFixture.componentInstance.selectedId.set(1);
        await treeSettle();
        expect(treeSelected()).toHaveLength(1);
        expect(treeSelected()[0]).toContain('Parent');
      });

      it('a press, click or Space on a select inside a row neither selects the row nor is cancelled', async () => {
        await treeSettle();
        const select: HTMLSelectElement | null = treeRows()[1].querySelector('select');
        if (!select) throw new Error('select not rendered');

        // A cancelled mousedown never focuses the select, so its list cannot open.
        const press: MouseEvent = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        select.dispatchEvent(press);
        select.click();
        const space: KeyboardEvent = new KeyboardEvent('keydown', {
          code: 'Space',
          bubbles: true,
          cancelable: true,
        });
        select.dispatchEvent(space);
        await treeSettle();

        expect(treeFixture.componentInstance.selectedId()).toBeNull();
        expect(press.defaultPrevented).toBe(false);
        expect(space.defaultPrevented).toBe(false);
      });
    });
  });

  describe('exportSnapshot', () => {
    function exporter(): DataTableComponent<ToyRow> {
      const tableDebug: DebugElement = fixture.debugElement.query(By.directive(DataTableComponent));
      if (!tableDebug) throw new Error('data-table not found');
      return tableDebug.componentInstance as DataTableComponent<ToyRow>;
    }

    it('flat: returns the filtered rows in display (sorted) order across the quick filter', async () => {
      host.rows.set([
        toyRow({ id: 1, name: 'apricot' }),
        toyRow({ id: 2, name: 'zebra' }),
        toyRow({ id: 3, name: 'apple' }),
        toyRow({ id: 4, name: 'banana' }),
      ]);
      await settle();

      const search: HTMLInputElement | null =
        root.querySelector<HTMLInputElement>('#filter-search');
      if (!search) throw new Error('search field not rendered');
      search.value = 'ap';
      search.dispatchEvent(new Event('input'));
      await settle();

      const headers: NodeListOf<HTMLElement> =
        root.querySelectorAll<HTMLElement>('thead tr:first-child th');
      const nameHeader: HTMLElement = headers[0];
      if (!nameHeader) throw new Error('name header not rendered');
      nameHeader.click();
      await settle();

      const snapshot: DataTableExportSnapshot<ToyRow> = exporter().exportSnapshot();
      expect(snapshot.rows.map((row: ToyRow): string | null => row.name)).toEqual([
        'apple',
        'apricot',
      ]);
      expect(bodyRows().map((row) => cellText(row, 0))).toEqual(['apple', 'apricot']);
    });

    it('columns follow the user order and exclude hide: true columns', async () => {
      host.rows.set([toyRow()]);
      await settle();

      const tableDebug: DebugElement = fixture.debugElement.query(By.directive(Table));
      if (!tableDebug) throw new Error('table not found');
      (tableDebug.componentInstance as Table<ToyRow>).onColReorder.emit({
        dragIndex: 0,
        dropIndex: 2,
      });
      await settle();

      const snapshot: DataTableExportSnapshot<ToyRow> = exporter().exportSnapshot();
      expect(snapshot.columns.map((column): string => column.colId)).toEqual([
        'amount',
        'day',
        'name',
        'tag',
        'nofilter',
        'custom',
      ]);
    });

    it('tree: a group row aggregate column exports the aggregate as its cell value', async () => {
      host.rows.set([
        toyRow({ id: 1, name: 'Parent', amount: null }),
        toyRow({ id: 2, name: 'Child A', amount: 10 }),
        toyRow({ id: 3, name: 'Child B', amount: 25 }),
      ]);
      host.columns.set([
        colDef<ToyRow, string | null>({
          colId: 'name',
          headerKey: 'transactions.colRecipient',
          valueGetter: (row: ToyRow): string | null => row.name,
        }),
        colDef<ToyRow, number | null>({
          colId: 'amount',
          headerKey: 'transactions.colAmount',
          aggFunc: 'sum',
        }),
      ]);
      host.options.set({
        getRowId: (row: ToyRow): number => row.id,
        emptyKey: 'transactions.empty',
        pagination: false,
        treeData: {
          getParentId: (row: ToyRow): number | null => (row.id === 1 ? null : 1),
          groupColId: 'name',
        },
      });
      await settle();

      const snapshot: DataTableExportSnapshot<ToyRow> = exporter().exportSnapshot();
      const group: ToyRow | undefined = snapshot.rows.find((row: ToyRow): boolean => row.id === 1);
      if (!group) throw new Error('group row not exported');
      const amountColumn: DataTableVisibleColDef<ToyRow, unknown> | undefined =
        snapshot.columns.find((column): boolean => column.colId === 'amount');
      if (!amountColumn) throw new Error('amount column not exported');

      expect(snapshot.cell(amountColumn, group)).toEqual({ value: 35, formatted: '35' });
    });
  });
});
