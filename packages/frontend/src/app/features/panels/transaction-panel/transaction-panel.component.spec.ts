import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  type TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { categoryRow } from '../../../core/utils/testing/category-row-fixture';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { TRACE_ID_A, serverError } from '../../../core/utils/testing/traced-response';
import { DockingController } from '../../../shared/docking/docking.controller';
import {
  account,
  transaction,
  transactionsResponse,
} from '../../transactions/testing/transaction-fixture';
import {
  provideTransactionsView,
  useNarrowView,
} from '../../transactions/testing/transactions-view';
import { TransactionEditor } from './transaction-editor';
import { TransactionPanelComponent } from './transaction-panel.component';
import { meStub, provideMe } from '../testing/me-stub';

const OK = { status: 204, statusText: 'No Content' } as const;
const CONFLICT = { status: 409, statusText: 'Conflict' } as const;

describe('TransactionPanelComponent', () => {
  let fixture: ComponentFixture<TransactionPanelComponent>;
  let httpMock: HttpTestingController;
  let root: HTMLElement;
  let editor: TransactionEditor;
  let selection: SelectionStore;
  let finance: FinanceStore;

  const ROWS: TransactionRow[] = [
    transaction({ id: 7, counterparty_name: 'Landlord', comment: 'Old note', category_id: 2 }),
    transaction({ id: 8, counterparty_name: 'Bakery', amount: 20, category_id: 3 }),
    transaction({ id: 9, purpose: 'Cash', amount: -5, category_id: 3 }),
  ];

  beforeEach(async () => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      imports: [TransactionPanelComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTransactionsView(),
        provideMe(),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    editor = TestBed.inject(TransactionEditor);
    selection = TestBed.inject(SelectionStore);
    finance = TestBed.inject(FinanceStore);
    useNarrowView(TestBed.inject(DockingController));
    fixture = TestBed.createComponent(TransactionPanelComponent);
    root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    finance.refresh();
    answerLoad(ROWS);
    await settle();
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    fixture.destroy();
    httpMock.match('/api/settings/date-presets');
    httpMock.verify();
    vi.unstubAllGlobals();
  });

  function answerLoad(rows: TransactionRow[]): void {
    httpMock.expectOne('/api/accounts').flush([account()]);
    httpMock.expectOne('/api/transactions').flush(transactionsResponse(rows));
    httpMock
      .expectOne('/api/categories')
      .flush([
        categoryRow({ id: 1, name: 'Living' }),
        categoryRow({ id: 2, name: 'Rent', parent_id: 1 }),
        categoryRow({ id: 3, name: 'Food', parent_id: 1 }),
        categoryRow({ id: 4, name: 'Shopping', pattern: 'market', color: '#112233' }),
        categoryRow({ id: 5, name: 'Groceries', pattern: 'bio', parent_id: 4 }),
      ]);
  }

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();
  }

  function button(label: string, parent: ParentNode = root): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      parent.querySelectorAll<HTMLButtonElement>('button'),
    ).find((el: HTMLButtonElement) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  function textarea(): HTMLTextAreaElement {
    const el: HTMLTextAreaElement | null = root.querySelector('textarea');
    if (!el) throw new Error('textarea not rendered');
    return el;
  }

  async function type(text: string): Promise<void> {
    textarea().value = text;
    textarea().dispatchEvent(new Event('input'));
    await settle();
  }

  function categoryText(): string {
    return root.querySelector('.category-field__text')?.textContent ?? '';
  }

  async function pickCategory(name: string): Promise<void> {
    root.querySelector<HTMLButtonElement>('.category-field__trigger')?.click();
    await settle();
    const row: HTMLElement | undefined = Array.from(
      document.querySelectorAll<HTMLElement>('.category-field__panel tbody tr'),
    ).find((el: HTMLElement) => el.textContent?.trim() === name);
    if (!row) throw new Error(`category "${name}" not offered`);
    row.click();
    await settle();
  }

  function patch(id = 7): TestRequest {
    return httpMock.expectOne({ method: 'PATCH', url: `/api/transactions/${id}` });
  }

  function alertText(): string {
    return root.querySelector('[role="alert"]')?.textContent ?? '';
  }

  it('says what to do while nothing is selected', () => {
    expect(root.textContent).toContain('Click a transaction in the table');
  });

  describe('one transaction', () => {
    beforeEach(async () => {
      await editor.activate(7);
      await settle();
    });

    it('shows its values and can only save a change', async () => {
      expect(root.textContent).toContain('Landlord');
      expect(textarea().value).toBe('Old note');
      expect(categoryText()).toBe('Living / Rent');
      expect(button('Save').disabled).toBe(true);

      await type('New note');
      expect(button('Save').disabled).toBe(false);
      await type('Old note');
      expect(button('Save').disabled).toBe(true);
    });

    it('saves comment and category with the values the edit started from', async () => {
      await type('');
      await pickCategory('Food');
      expect(categoryText()).toBe('Living / Food');
      button('Save').click();
      button('Save').click();
      const request: TestRequest = patch();
      expect(request.request.body).toEqual({
        expected: { comment: 'Old note', category_id: 2 },
        next: { comment: null, category_id: 3 },
      });
      await settle();
      expect(button('Save').disabled).toBe(true);
      request.flush(null, OK);
      await settle();
      expect(finance.transactions()[0]).toMatchObject({ comment: null, category_id: 3 });
      expect(editor.dirty()).toBe(false);
    });

    it('takes the category off', async () => {
      root.querySelector<HTMLButtonElement>('.category-field__trigger')?.click();
      await settle();
      button('Assign automatically', document).click();
      await settle();
      expect(categoryText()).toBe('No category');
      expect(editor.values()?.category_id).toBeNull();
    });

    describe('without a category of its own', () => {
      const HINT = 'Assigned automatically';

      function swatch(): string | undefined {
        return root.querySelector<HTMLElement>('app-category-field app-category-swatch')?.style
          .backgroundColor;
      }

      async function show(row: Partial<TransactionRow>): Promise<void> {
        finance.reload();
        answerLoad([transaction({ id: 7, comment: null, category_id: null, ...row })]);
        await settle();
      }

      it('shows the category whose pattern matches, and saves nothing for it', async () => {
        await show({ purpose: 'Farmers market' });
        expect(categoryText()).toBe('Shopping');
        expect(swatch()).toBe('#112233');
        expect(root.textContent).toContain(HINT);
        expect(editor.values()?.category_id).toBeNull();
        expect(button('Save').disabled).toBe(true);
      });

      it('follows the comment, which is matched too, and inherits the colour', async () => {
        await show({ purpose: 'Cash' });
        expect(categoryText()).toBe('No category');
        expect(swatch()).toBeUndefined();
        expect(root.textContent).not.toContain(HINT);

        await type('bio');
        expect(categoryText()).toBe('Shopping / Groceries');
        expect(swatch()).toBe('#112233');
      });

      it('shows a chosen category instead, without the hint', async () => {
        await show({ purpose: 'Farmers market', category_id: 2 });
        expect(categoryText()).toBe('Living / Rent');
        expect(root.textContent).not.toContain(HINT);
      });

      it('names the matched category of several ticked transactions', async () => {
        finance.reload();
        answerLoad([
          transaction({ id: 7, category_id: null, purpose: 'Farmers market' }),
          transaction({ id: 8, category_id: null, purpose: 'Flea market' }),
        ]);
        selection.tickedIds.set(new Set([7, 8]));
        await settle();
        expect(root.querySelector('dd')?.textContent).toBe('Shopping (automatic)');
      });
    });

    it('gives a change up on Cancel', async () => {
      await type('New note');
      button('Cancel').click();
      await settle();
      expect(textarea().value).toBe('Old note');
    });

    it('does not take over values that a reload brought in the meantime', async () => {
      await type('New note');
      finance.reload();
      answerLoad([{ ...ROWS[0], comment: 'Somebody else' }]);
      await settle();
      expect(textarea().value).toBe('New note');

      button('Save').click();
      const request: TestRequest = patch();
      expect((request.request.body as { expected: unknown }).expected).toEqual({
        comment: 'Old note',
        category_id: 2,
      });
      request.flush({ error: 'conflict' }, CONFLICT);
      await settle();
      expect(alertText()).toContain('changed elsewhere');
      expect(textarea().value).toBe('New note');
      expect(button('Save').disabled).toBe(true);

      button('Discard my change and show the current values').click();
      answerLoad([{ ...ROWS[0], comment: 'Somebody else' }]);
      await settle();
      expect(alertText()).toBe('');
      expect(textarea().value).toBe('Somebody else');
    });

    it('keeps the input after another failure and can try again', async () => {
      await type('New note');
      button('Save').click();
      patch().flush('boom', serverError(TRACE_ID_A));
      await settle();
      expect(alertText()).toContain(TRACE_ID_A);
      expect(textarea().value).toBe('New note');
      button('Save').click();
      patch().flush(null, OK);
      await settle();
      expect(alertText()).toBe('');
    });

    it('asks before another transaction replaces unsaved input', async () => {
      await type('New note');
      const activated: Promise<boolean> = editor.activate(8);
      await settle();
      button('Keep editing', document).click();
      await expect(activated).resolves.toBe(false);
      expect(selection.transactionId()).toBe(7);

      const again: Promise<boolean> = editor.activate(8);
      await settle();
      button('Discard', document).click();
      await expect(again).resolves.toBe(true);
      await settle();
      expect(root.textContent).toContain('Bakery');
      expect(editor.dirty()).toBe(false);
    });

    it('keeps the input when the panel is closed and opened again', async () => {
      await type('New note');
      fixture.destroy();
      fixture = TestBed.createComponent(TransactionPanelComponent);
      root = fixture.nativeElement as HTMLElement;
      await settle();
      expect(textarea().value).toBe('New note');
    });

    it('puts the focus where a command wants the user to continue', async () => {
      await editor.open(8, 'comment');
      await settle();
      expect(document.activeElement).toBe(textarea());
      await editor.open(8, 'category');
      await settle();
      expect(document.activeElement?.className).toBe('category-field__trigger');
    });
  });

  describe('several transactions', () => {
    beforeEach(async () => {
      selection.tickedIds.set(new Set([7, 8]));
      await settle();
    });

    function post(): TestRequest {
      return httpMock.expectOne({ method: 'POST', url: '/api/transactions/assign-category' });
    }

    it('shows them with their sum and needs a category first', async () => {
      expect(root.textContent).toContain('2 transactions');
      expect(root.querySelector('.transaction-panel__amount')?.textContent).toContain('7.50');
      expect(root.textContent).toContain('Mixed categories');
      expect(button('Assign').disabled).toBe(true);
      selection.tickedIds.set(new Set([8, 9]));
      await settle();
      expect(root.querySelector('.transaction-panel__facts')?.textContent).toContain(
        'Living / Food',
      );
    });

    it('assigns all in one request and clears the ticks once it is saved', async () => {
      await pickCategory('Living');
      button('Assign').click();
      const request: TestRequest = post();
      expect(request.request.body).toEqual({
        items: [
          { id: 7, expected: { comment: 'Old note', category_id: 2 } },
          { id: 8, expected: { comment: null, category_id: 3 } },
        ],
        category_id: 1,
      });
      expect(selection.tickedIds().size).toBe(2);
      request.flush(null, OK);
      await settle();
      expect(selection.tickedIds().size).toBe(0);
      expect(finance.transactions().map((row) => row.category_id)).toEqual([1, 1, 3]);
    });

    it('says how many were changed elsewhere and keeps the ticks', async () => {
      await pickCategory('Living');
      button('Assign').click();
      post().flush({ error: 'conflict', conflictIds: [8] }, CONFLICT);
      await settle();
      expect(alertText()).toContain('1 of the selected transactions');
      expect(button('Assign').disabled).toBe(true);
      expect(selection.tickedIds().size).toBe(2);
    });

    it('does not turn a draft of one of them into a conflict', async () => {
      selection.clearTicks();
      await editor.activate(7);
      editor.edit({ comment: 'New note' });
      selection.tickedIds.set(new Set([7, 8]));
      await settle();
      await pickCategory('Living');
      button('Assign').click();
      post().flush(null, OK);
      await settle();

      expect(textarea().value).toBe('New note');
      button('Save').click();
      const request: TestRequest = patch();
      expect(request.request.body).toEqual({
        expected: { comment: 'Old note', category_id: 1 },
        next: { comment: 'New note', category_id: 1 },
      });
      request.flush(null, OK);
    });

    it('drops the ticks when a single one is to be edited', async () => {
      await editor.open(9, 'comment');
      await settle();
      expect(selection.tickedIds().size).toBe(0);
      expect(root.textContent).toContain('Cash');
    });
  });

  describe('roles', () => {
    function hasButton(label: string): boolean {
      return Array.from(root.querySelectorAll('button')).some(
        (el: HTMLButtonElement): boolean => el.textContent?.trim() === label,
      );
    }

    it('shows a viewer the values of a transaction, without anything to change them', async () => {
      meStub().role.set('viewer');
      await editor.activate(7);
      await settle();

      expect(root.textContent).toContain('Living / Rent');
      expect(root.textContent).toContain('Old note');
      expect(root.querySelector('textarea')).toBeNull();
      expect(root.querySelector('app-category-field')).toBeNull();
      expect(hasButton('Save')).toBe(false);
    });

    it('offers a viewer no category for several ticked transactions', async () => {
      meStub().role.set('viewer');
      selection.tickedIds.set(new Set([8, 9]));
      await settle();

      expect(root.textContent).toContain('Living / Food');
      expect(root.querySelector('app-category-field')).toBeNull();
      expect(hasButton('Assign')).toBe(false);
      expect(hasButton('Clear selection')).toBe(true);
    });

    it.each(['editor', 'owner'] as const)('lets an %s edit', async (role) => {
      meStub().role.set(role);
      await editor.activate(7);
      await settle();

      expect(textarea().value).toBe('Old note');
      expect(root.querySelector('app-category-field')).not.toBeNull();
      expect(hasButton('Save')).toBe(true);
    });

    it('lets the user leave a draft that the role no longer allows to save', async () => {
      await editor.activate(7);
      await settle();
      await type('New note');
      expect(editor.dirty()).toBe(true);

      meStub().role.set('viewer');
      await settle();

      expect(editor.dirty()).toBe(false);
      expect(await editor.activate(8)).toBe(true);
      expect(document.querySelector('app-unsaved-dialog')).toBeNull();
    });
  });
});
