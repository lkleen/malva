import { Dialog } from '@angular/cdk/dialog';
import { editableFieldsOf, type CategorySave } from '../../../core/finance/category-save';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { ApplicationRef, NgZone, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryEditableFields, CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { TaxSection, TaxTagCode } from '@malva/shared/contracts/tax-tags';
import { EMPTY, Subject, throwError, type Observable } from 'rxjs';
import { TaxSectionsService } from '../../../core/services/tax-sections.service';
import { TaxTagsService } from '../../../core/services/tax-tags.service';
import { categoryRow } from '../../../core/utils/testing/category-row-fixture';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { account, transaction } from '../../transactions/testing/transaction-fixture';
import { CategoryDialogs } from '../category-dialogs';
import { type CategoryEditSource } from './category-edit-dialog.model';
import {
  TRACE_ID_A,
  failedRequest,
  traceparentOf,
} from '../../../core/utils/testing/traced-response';

function section(code: string, name: string): TaxSection {
  return {
    code,
    name,
    form: null,
    belongs: `${name} belongs`,
    excludes: null,
    receipts: null,
    note: null,
  };
}

const NEW_FIELDS: CategoryEditableFields = editableFieldsOf(categoryRow({ name: 'Shop' }));

describe('CategoryEditDialogComponent', () => {
  let service: CategoryDialogs;
  let appRef: ApplicationRef;
  let source: CategoryEditSource;
  let saves: Subject<CategoryRow>;
  let saveCalls: CategorySave[];
  let categories: WritableSignal<readonly CategoryRow[]>;
  let tags: WritableSignal<ReadonlyMap<number, TaxTagCode> | null>;
  let applySaved: ReturnType<typeof vi.fn>;

  let loadTags: () => Observable<void>;

  beforeEach(() => {
    // Fake from the start: the debounce reuses the timer of its first emission.
    vi.useFakeTimers();
    installMutationObserverMock();
    tags = signal<ReadonlyMap<number, TaxTagCode> | null>(new Map<number, TaxTagCode>());
    applySaved = vi.fn();
    const sections: readonly TaxSection[] = [
      section('St-VA', 'Insurance'),
      section('St-WK', 'Work costs'),
    ];
    loadTags = (): Observable<void> => EMPTY;
    TestBed.configureTestingModule({
      providers: [
        CategoryDialogs,
        { provide: TaxTagsService, useValue: { tags, load: () => loadTags(), applySaved } },
        {
          provide: TaxSectionsService,
          useValue: { sections: signal(sections), load: () => EMPTY },
        },
      ],
    });
    service = TestBed.inject(CategoryDialogs);
    appRef = TestBed.inject(ApplicationRef);
    saves = new Subject<CategoryRow>();
    saveCalls = [];
    categories = signal<readonly CategoryRow[]>([
      categoryRow({ id: 1, name: 'Living' }),
      categoryRow({ id: 2, name: 'Food', parent_id: 1, pattern: 'bakery' }),
      categoryRow({ id: 3, name: 'Child', parent_id: 2 }),
      categoryRow({ id: 4, name: 'Groceries', pattern: 'market' }),
    ]);
    const accounts: readonly AccountRow[] = [account({ id: 1 })];
    const transactions: readonly TransactionRow[] = [
      transaction({ id: 1, purpose: 'Rewe market', value_date: '2026-09-03' }),
      transaction({ id: 2, purpose: 'Rewe online', category_id: 4, value_date: '2026-09-02' }),
      transaction({ id: 3, purpose: 'Rewe plain', value_date: '2026-09-01' }),
      transaction({ id: 4, purpose: 'Rewe kept', category_id: 2, value_date: '2026-08-01' }),
      transaction({ id: 5, purpose: 'Other thing', value_date: '2026-07-01' }),
    ];
    source = {
      categories,
      transactions: signal(transactions),
      accounts: signal(accounts),
      accountsById: signal(new Map(accounts.map((a: AccountRow) => [a.id, a]))),
      categoryPathsById: signal(
        new Map<number, string>([
          [1, 'Living'],
          [2, 'Living / Food'],
          [3, 'Living / Food / Child'],
          [4, 'Groceries'],
        ]),
      ),
      saveCategory: (save: CategorySave) => {
        saveCalls.push(save);
        return saves;
      },
    };
  });

  afterEach(() => {
    try {
      // RxJS reports errors from a timer. Fire what is pending, or a hidden error never surfaces.
      vi.runOnlyPendingTimers();
    } finally {
      vi.useRealTimers();
      TestBed.inject(Dialog).closeAll();
    }
  });

  /** Renders inside the zone, as the app does. Outside it, effects cause NG0101 (recursive tick). */
  function render(): void {
    TestBed.inject(NgZone).run((): void => appRef.tick());
  }

  async function settle(): Promise<void> {
    render();
    await vi.advanceTimersByTimeAsync(50);
    render();
  }

  /** Runs the 300 ms debounce of the preview. */
  function flushPreview(): void {
    render();
    vi.advanceTimersByTime(300);
    render();
  }

  function dialog(): HTMLElement {
    const el: HTMLElement | null = document.querySelector('app-category-edit-dialog');
    if (!el) throw new Error('category dialog not rendered');
    return el;
  }

  function button(label: string): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      dialog().querySelectorAll<HTMLButtonElement>('button'),
    ).find((el: HTMLButtonElement) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  function input(id: string): HTMLInputElement {
    const el: HTMLInputElement | null = dialog().querySelector<HTMLInputElement>(`#${id}`);
    if (!el) throw new Error(`#${id} not rendered`);
    return el;
  }

  function type(el: HTMLInputElement, text: string): void {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    render();
  }

  function previewRow(text: string): string {
    const found: HTMLTableRowElement | undefined = Array.from(
      dialog().querySelectorAll<HTMLTableRowElement>('app-data-table tbody tr'),
    ).find((el: HTMLTableRowElement) => el.textContent?.includes(text));
    if (!found) throw new Error(`preview row "${text}" not rendered`);
    return found.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  function summary(): string {
    return dialog().querySelector('.category-edit__summary')?.textContent?.trim() ?? '';
  }

  async function openCreate(): Promise<void> {
    service.openCreate(source, NEW_FIELDS);
    await settle();
  }

  async function openEdit(category: CategoryRow): Promise<void> {
    service.openEdit(source, category);
    await settle();
  }

  it('prefills a new category, focuses the name and needs a name to create', async () => {
    await openCreate();

    expect(dialog().querySelector('h2')?.textContent?.trim()).toBe('New category');
    expect(input('category-edit-name').value).toBe('Shop');
    expect(document.activeElement).toBe(input('category-edit-name'));
    expect(button('Create').disabled).toBe(false);
    expect(summary()).toBe('0 matching · 0 assigned here');

    type(input('category-edit-name'), '  ');
    expect(button('Create').disabled).toBe(true);
  });

  it('updates the preview 300 ms after the pattern changed and classifies each hit', async () => {
    await openCreate();

    type(input('category-edit-pattern'), 'rewe');
    render();
    expect(summary()).toBe('0 matching · 0 assigned here');
    flushPreview();

    expect(summary()).toBe('4 matching · 1 assigned here');
    expect(previewRow('Rewe plain')).toContain('Assigned here');
    expect(previewRow('Rewe market')).toContain('Claimed first by Groceries');
    expect(previewRow('Rewe online')).toContain('Stored as Groceries');
    expect(previewRow('Rewe kept')).toContain('Stored as Living / Food');
  });

  it('counts a transaction stored in the edited category as stored here', async () => {
    await openEdit(categoryRow({ id: 2, name: 'Food', parent_id: 1, pattern: 'rewe' }));

    expect(previewRow('Rewe kept')).toContain('Stored here');
    expect(previewRow('Rewe plain')).toContain('Assigned here');
  });

  it('disables Create and shows an error for an invalid regular expression', async () => {
    await openCreate();

    type(input('category-edit-pattern'), '(rewe');
    dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
    render();
    flushPreview();

    expect(dialog().querySelector('.category-edit__problem')?.getAttribute('role')).toBe('alert');
    expect(button('Create').disabled).toBe(true);
    expect(summary()).toBe('0 matching · 0 assigned here');
  });

  it('keeps Apply disabled until something changed and sends the draft as an update', async () => {
    const category: CategoryRow = categoryRow({
      id: 2,
      name: 'Food',
      parent_id: 1,
      skip_in_reports: false,
    });
    await openEdit(category);

    expect(button('Apply').disabled).toBe(true);
    type(input('category-edit-name'), 'Groceries 2');
    expect(button('Apply').disabled).toBe(false);

    button('Apply').click();
    render();
    const fields: CategoryEditableFields = editableFieldsOf(category);
    expect(saveCalls).toEqual([
      {
        kind: 'update',
        category,
        next: { ...fields, name: 'Groceries 2' },
        taxTag: { expected: null, next: null },
      },
    ]);
    expect(button('Apply').disabled).toBe(true);

    saves.next(category);
    await settle();
    expect(document.querySelector('app-category-edit-dialog')).toBeNull();
  });

  function taxSelect(): HTMLSelectElement {
    const el: HTMLSelectElement | null =
      dialog().querySelector<HTMLSelectElement>('#category-edit-tax');
    if (!el) throw new Error('tax select not rendered');
    return el;
  }

  function pickTax(value: string): void {
    const el: HTMLSelectElement = taxSelect();
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    render();
  }

  it('lets an edit that only changes the tax section be saved, expecting the opened tag', async () => {
    tags.set(new Map<number, TaxTagCode>([[2, 'St-VA']]));
    const category: CategoryRow = categoryRow({
      id: 2,
      name: 'Food',
      parent_id: 1,
      skip_in_reports: false,
    });
    await openEdit(category);

    expect(taxSelect().value).toBe('St-VA');
    expect(button('Apply').disabled).toBe(true);
    pickTax('St-WK');
    expect(button('Apply').disabled).toBe(false);
    expect(dialog().querySelector('app-tax-description')?.textContent).toContain(
      'Work costs belongs',
    );

    // A change made elsewhere meanwhile must not move `expected`.
    tags.set(new Map<number, TaxTagCode>([[2, 'St-0']]));
    button('Apply').click();
    render();
    expect(saveCalls[0]).toMatchObject({ taxTag: { expected: 'St-VA', next: 'St-WK' } });

    saves.next(category);
    await settle();
    expect(applySaved).toHaveBeenCalledWith(2, 'St-WK');
  });

  it('sends the chosen tax section on create and records it under the new id', async () => {
    await openCreate();

    pickTax('St-0');
    button('Create').click();
    render();
    expect(saveCalls[0]).toMatchObject({ kind: 'create', taxTag: 'St-0' });

    saves.next(categoryRow({ id: 9, name: 'Shop' }));
    await settle();
    expect(applySaved).toHaveBeenCalledWith(9, 'St-0');
  });

  it('labels the inherit option with what the chosen parent resolves to', async () => {
    tags.set(new Map<number, TaxTagCode>([[1, 'St-VA']]));
    await openCreate();

    const inheritText = (): string => taxSelect().options[0].textContent?.trim() ?? '';
    expect(inheritText()).toBe('As parent category: none');
    // Pick the parent through the picker's selection signal: the first tree item is "Living".
    const item: HTMLElement | undefined = Array.from(
      dialog().querySelectorAll<HTMLElement>('app-category-picker *'),
    ).find((el: HTMLElement) => el.children.length === 0 && el.textContent?.trim() === 'Living');
    if (!item) throw new Error('parent option not rendered');
    item.click();
    render();

    expect(inheritText()).toContain('St-VA');
    expect(dialog().querySelector('app-tax-description')?.textContent).toContain(
      'Insurance belongs',
    );
  });

  it('excludes the category and its subtree from the parent choices', async () => {
    await openEdit(categoryRow({ id: 2, name: 'Food', parent_id: 1 }));

    const text: string = dialog().querySelector('app-category-picker')?.textContent ?? '';
    expect(text).toContain('Living');
    expect(text).toContain('Groceries');
    expect(text).not.toContain('Child');
  });

  it('shows the conflict message and keeps Apply disabled on a 409', async () => {
    await openEdit(categoryRow({ id: 2, name: 'Food', parent_id: 1 }));

    type(input('category-edit-name'), 'Changed');
    button('Apply').click();
    saves.error(new HttpErrorResponse({ status: 409 }));
    render();

    expect(dialog().querySelector('.app-dialog__error')?.textContent).toContain(
      'changed elsewhere',
    );
    expect(button('Apply').disabled).toBe(true);
  });

  it('shows the cycle message on a 400 cycle error', async () => {
    await openEdit(categoryRow({ id: 2, name: 'Food', parent_id: 1 }));

    type(input('category-edit-name'), 'Changed');
    button('Apply').click();
    saves.error(new HttpErrorResponse({ status: 400, error: { error: 'cycle' } }));
    render();

    expect(dialog().querySelector('.app-dialog__error')?.textContent).toContain('subcategories');
    expect(button('Apply').disabled).toBe(false);
  });

  it.each([TRACE_ID_A, undefined])(
    'shows the trace id of a failed save exactly when answered (%s)',
    async (traceId: string | undefined) => {
      await openEdit(categoryRow({ id: 2, name: 'Food', parent_id: 1 }));
      type(input('category-edit-name'), 'Changed');
      button('Apply').click();
      saves.error(
        new HttpErrorResponse({
          status: 500,
          headers: new HttpHeaders(traceId === undefined ? {} : traceparentOf(traceId)),
        }),
      );
      render();

      expect(dialog().querySelector('.app-dialog__error')).not.toBeNull();
      expect(dialog().querySelector('.trace-id__value')?.textContent ?? undefined).toBe(traceId);
    },
  );

  it('says why the category cannot be saved when the tax tags cannot be loaded', async () => {
    tags.set(null);
    loadTags = (): Observable<void> => throwError(() => failedRequest(TRACE_ID_A));
    await openEdit(categoryRow({ id: 2, name: 'Food', parent_id: 1 }));

    const error: string = dialog().querySelector('.app-dialog__error')?.textContent ?? '';
    expect(error).toContain(
      'The tax sections could not be loaded, so the category cannot be saved.',
    );
    expect(error).toContain(TRACE_ID_A);
    expect(button('Apply').disabled).toBe(true);
  });
});
