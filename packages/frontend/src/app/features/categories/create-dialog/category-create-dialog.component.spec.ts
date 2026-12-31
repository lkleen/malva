import { Dialog } from '@angular/cdk/dialog';
import { editableFieldsOf, type CategorySave } from '../../../core/finance/category-save';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { ApplicationRef, NgZone, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { CategoryEditableFields, CategoryRow } from '@malva/shared/contracts/categories';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import type { TaxSection, TaxTagCode } from '@malva/shared/contracts/tax-tags';
import { EMPTY, Subject, of, throwError, type Observable } from 'rxjs';
import { FinanceStore } from '../../../core/finance/finance.store';
import { TaxSectionsService } from '../../../core/services/tax-sections.service';
import { TaxTagsService } from '../../../core/services/tax-tags.service';
import { categoryRow } from '../../../core/utils/testing/category-row-fixture';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { account, transaction } from '../../transactions/testing/transaction-fixture';
import { CategoryDialogs } from '../category-dialogs';
import { type CategoryEditSource } from '../category-form/category-form.model';
import {
  TRACE_ID_A,
  failedRequest,
  traceparentOf,
} from '../../../core/utils/testing/traced-response';
import { provideMe } from '../../panels/testing/me-stub';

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

describe('CategoryCreateDialogComponent', () => {
  let service: CategoryDialogs;
  let appRef: ApplicationRef;
  let source: CategoryEditSource & Pick<FinanceStore, 'categoryColorsById'>;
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
        provideMe(),
        { provide: FinanceStore, useFactory: () => source },
        { provide: TaxTagsService, useValue: { tags, load: () => loadTags(), applySaved } },
        {
          provide: TaxSectionsService,
          useValue: { sections: signal(sections), load: () => EMPTY },
        },
      ],
    });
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
      categoryColorsById: signal(new Map<number, string>()),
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
    service = TestBed.inject(CategoryDialogs);
    appRef = TestBed.inject(ApplicationRef);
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
    const el: HTMLElement | null = document.querySelector('app-category-create-dialog');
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
    return dialog().querySelector('.category-matches__summary')?.textContent?.trim() ?? '';
  }

  async function openCreate(): Promise<void> {
    service.openCreate(NEW_FIELDS);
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

  it('disables Create and shows an error for an invalid regular expression', async () => {
    await openCreate();

    type(input('category-edit-pattern'), '(rewe');
    dialog().querySelector<HTMLInputElement>('app-category-form input[type="checkbox"]')?.click();
    render();
    flushPreview();

    expect(dialog().querySelector('.category-edit__problem')?.getAttribute('role')).toBe('alert');
    expect(button('Create').disabled).toBe(true);
    expect(summary()).toBe('0 matching · 0 assigned here');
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

  it('sends the chosen tax section on create and records it under the new id', async () => {
    await openCreate();

    pickTax('St-0');
    button('Create').click();
    render();
    expect(saveCalls[0]).toMatchObject({ kind: 'create', taxTag: 'St-0' });

    saves.next(categoryRow({ id: 9, name: 'Shop' }));
    await settle();
    expect(applySaved).toHaveBeenCalledWith(9, 'St-0');
    expect(document.querySelector('app-category-create-dialog')).toBeNull();
  });

  it('labels the inherit option with what the chosen parent resolves to', async () => {
    tags.set(new Map<number, TaxTagCode>([[1, 'St-VA']]));
    await openCreate();

    const inheritText = (): string => taxSelect().options[0].textContent?.trim() ?? '';
    expect(inheritText()).toBe('As parent category: none');
    dialog().querySelector<HTMLButtonElement>('.category-field__trigger')?.click();
    await settle();
    const item: HTMLTableRowElement | undefined = Array.from(
      document.querySelectorAll<HTMLTableRowElement>('.category-field__panel tbody tr'),
    ).find((el: HTMLTableRowElement) => el.textContent?.trim() === 'Living');
    if (!item) throw new Error('parent option not rendered');
    item.click();
    await settle();

    expect(inheritText()).toContain('St-VA');
    expect(dialog().querySelector('app-tax-description')?.textContent).toContain(
      'Insurance belongs',
    );
  });

  it.each([TRACE_ID_A, undefined])(
    'stays open and shows the trace id of a failed save exactly when answered (%s)',
    async (traceId: string | undefined) => {
      await openCreate();
      button('Create').click();
      saves.error(
        new HttpErrorResponse({
          status: 500,
          headers: new HttpHeaders(traceId === undefined ? {} : traceparentOf(traceId)),
        }),
      );
      await settle();

      expect(dialog().querySelector('.app-dialog__error')).not.toBeNull();
      expect(dialog().querySelector('.trace-id__value')?.textContent ?? undefined).toBe(traceId);
      expect(button('Create').disabled).toBe(false);
    },
  );

  it('says why the category cannot be saved without the tax tags, and tries again', async () => {
    tags.set(null);
    loadTags = (): Observable<void> => throwError(() => failedRequest(TRACE_ID_A));
    await openCreate();

    const error: string = dialog().querySelector('.app-dialog__error')?.textContent ?? '';
    expect(error).toContain('so the category cannot be saved');
    expect(error).toContain(TRACE_ID_A);
    expect(button('Create').disabled).toBe(true);

    loadTags = (): Observable<void> => {
      tags.set(new Map<number, TaxTagCode>());
      return of(undefined);
    };
    button('Try again').click();
    await settle();
    expect(button('Create').disabled).toBe(false);
  });
});
