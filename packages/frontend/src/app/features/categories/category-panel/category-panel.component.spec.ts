import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  type TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { CategoryRow, CategoryUpdateRequest } from '@malva/shared/contracts/categories';
import type { TaxSection, TaxTag } from '@malva/shared/contracts/tax-tags';
import { editableFieldsOf } from '../../../core/finance/category-save';
import { FinanceStore } from '../../../core/finance/finance.store';
import { TaxDataService } from '../../../core/services/tax-data.service';
import { TaxSectionsService } from '../../../core/services/tax-sections.service';
import { categoryRow } from '../../../core/utils/testing/category-row-fixture';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { TRACE_ID_A, serverError } from '../../../core/utils/testing/traced-response';
import { DockingController, provideDocking } from '../../../shared/docking/docking.controller';
import {
  account,
  transaction,
  transactionsResponse,
} from '../../transactions/testing/transaction-fixture';
import { CATEGORIES_LAYOUT } from '../categories.layout';
import { CategoryTransactionsPanelComponent } from '../category-transactions-panel/category-transactions-panel.component';
import { CategoryEditor } from './category-editor';
import { CategoryPanelComponent } from './category-panel.component';
import { meStub, provideMe } from '../../panels/testing/me-stub';

const LIVING: CategoryRow = categoryRow({ id: 1, name: 'Living' });
const FOOD: CategoryRow = categoryRow({ id: 2, name: 'Food', parent_id: 1, pattern: 'bakery' });
const CHILD: CategoryRow = categoryRow({ id: 3, name: 'Child', parent_id: 2 });
const OTHER: CategoryRow = categoryRow({ id: 4, name: 'Groceries' });
const CATEGORIES: CategoryRow[] = [LIVING, FOOD, CHILD, OTHER];

function section(code: string, name: string): TaxSection {
  return { code, name, form: null, belongs: name, excludes: null, receipts: null, note: null };
}

const SECTIONS: TaxSection[] = [section('St-VA', 'Insurance'), section('St-WK', 'Work costs')];

describe('CategoryPanelComponent', () => {
  let httpMock: HttpTestingController;
  let editor: CategoryEditor;
  let fixture: ComponentFixture<CategoryPanelComponent>;
  let root: HTMLElement;

  beforeEach(async () => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideDocking(CATEGORIES_LAYOUT),
        CategoryEditor,
        provideMe(),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    TestBed.inject(DockingController).narrow.set(true);
    editor = TestBed.inject(CategoryEditor);
    TestBed.inject(FinanceStore).refresh();
    answerFinance(CATEGORIES);
    TestBed.inject(TaxDataService).ensureLoaded();
    answerTax([{ category_id: 2, code: 'St-VA' }]);
    httpMock.expectOne('/api/tax-sections').flush(SECTIONS);
    show();
    await settle();
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  function show(): void {
    fixture = TestBed.createComponent(CategoryPanelComponent);
    root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
  }

  function answerFinance(categories: CategoryRow[]): void {
    httpMock.expectOne('/api/accounts').flush([account({ id: 1 })]);
    httpMock.expectOne('/api/categories').flush(categories);
    httpMock
      .expectOne('/api/transactions')
      .flush(
        transactionsResponse([
          transaction({ id: 1, counterparty_name: 'Shop', purpose: 'bakery', category_id: null }),
          transaction({ id: 2, counterparty_name: 'Market', purpose: 'x', category_id: 4 }),
        ]),
      );
  }

  function answerTax(tags: TaxTag[]): void {
    httpMock.expectOne('/api/tax-tags').flush(tags);
  }

  async function settle(): Promise<void> {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    TestBed.tick();
  }

  function button(label: string, parent: ParentNode = root): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      parent.querySelectorAll<HTMLButtonElement>('button'),
    ).find((el) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  function field<T extends HTMLElement = HTMLInputElement>(name: string): T {
    const el: T | null = root.querySelector<T>(`#category-edit-${name}`);
    if (!el) throw new Error(`field ${name} not rendered`);
    return el;
  }

  async function type(name: string, value: string): Promise<void> {
    field(name).value = value;
    field(name).dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  }

  async function edit(id: number): Promise<void> {
    await editor.activate(id);
    await settle();
  }

  function put(id = 2): TestRequest {
    return httpMock.expectOne({ method: 'PUT', url: `/api/categories/${id}` });
  }

  function alertText(): string {
    return root.querySelector('[role="alert"]')?.textContent ?? '';
  }

  it('says what to do while no category is chosen', () => {
    expect(root.textContent).toContain('Click a category');
  });

  it('saves a change over the values it started from, once', async () => {
    await edit(2);
    expect(field('name').value).toBe('Food');
    expect(field<HTMLSelectElement>('tax').value).toBe('St-VA');
    expect(button('Save').disabled).toBe(true);

    await type('name', 'Food and drink');
    button('Save').click();
    button('Save').click();
    const request: TestRequest = put();
    expect(request.request.body).toEqual({
      expected: editableFieldsOf(FOOD),
      next: { ...editableFieldsOf(FOOD), name: 'Food and drink' },
      taxTag: { expected: 'St-VA', next: 'St-VA' },
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    expect(field('name').value).toBe('Food and drink');
    expect(button('Save').disabled).toBe(true);
    expect(editor.state()?.changed()).toBe(false);
  });

  it('sets a colour, and goes back to the one of the parent', async () => {
    TestBed.inject(FinanceStore).reload();
    answerFinance([
      categoryRow({ id: 1, name: 'Living', color: '#112233' }),
      categoryRow({ id: 2, name: 'Rent', parent_id: 1 }),
    ]);
    await edit(2);
    expect(field('color').value).toBe('#112233');
    expect(root.textContent).toContain('As parent category');

    await type('color', '#abcdef');
    button('Save').click();
    const request: TestRequest = put();
    expect((request.request.body as CategoryUpdateRequest).next.color).toBe('#abcdef');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    button('Use parent’s color').click();
    await settle();
    expect(field('color').value).toBe('#112233');
    expect(document.activeElement).toBe(field('color'));
    button('Save').click();
    const second: TestRequest = put();
    expect((second.request.body as CategoryUpdateRequest).next.color).toBeNull();
    second.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('gives a change up on Cancel', async () => {
    await edit(2);
    await type('name', 'Changed');
    button('Cancel').click();
    await settle();
    expect(field('name').value).toBe('Food');
  });

  it('offers every category but itself and those below as the parent', async () => {
    await edit(2);
    root.querySelector<HTMLButtonElement>('.category-field__trigger')?.click();
    await settle();
    const text: string = document.querySelector('.category-field__panel')?.textContent ?? '';
    expect(text).toContain('Living');
    expect(text).toContain('Groceries');
    expect(text).not.toContain('Child');
  });

  it('follows a reload while untouched, and keeps the input once changed', async () => {
    await edit(2);
    TestBed.inject(FinanceStore).reload();
    answerFinance([LIVING, { ...FOOD, name: 'Theirs' }, CHILD, OTHER]);
    await settle();
    expect(field('name').value).toBe('Theirs');

    await type('name', 'Mine');
    TestBed.inject(FinanceStore).reload();
    answerFinance([LIVING, { ...FOOD, name: 'Theirs again' }, CHILD, OTHER]);
    await settle();
    expect(field('name').value).toBe('Mine');
    button('Save').click();
    expect((put().request.body as { expected: CategoryRow }).expected.name).toBe('Theirs');
  });

  it('follows a tax section that is renamed next door while the category is being edited', async () => {
    await edit(2);
    await type('comment', 'Draft');
    TestBed.inject(TaxSectionsService)
      .update('St-VA', { expected: SECTIONS[0], next: { ...SECTIONS[0], code: 'St-NEW' } })
      .subscribe();
    httpMock
      .expectOne('/api/tax-sections/St-VA')
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    expect(field<HTMLSelectElement>('tax').value).toBe('St-NEW');
    expect(field('comment').value).toBe('Draft');
    button('Save').click();
    expect((put().request.body as { taxTag: unknown }).taxTag).toEqual({
      expected: 'St-NEW',
      next: 'St-NEW',
    });
  });

  it('keeps the input after a conflict and offers the current values', async () => {
    await edit(2);
    await type('name', 'Mine');
    button('Save').click();
    put().flush({ error: 'conflict' }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(alertText()).toContain('changed elsewhere');
    expect(field('name').value).toBe('Mine');
    expect(button('Save').disabled).toBe(true);

    button('Discard my change and show the current values').click();
    answerFinance([LIVING, { ...FOOD, name: 'Theirs' }, CHILD, OTHER]);
    answerTax([]);
    await settle();
    expect(alertText()).toBe('');
    expect(field('name').value).toBe('Theirs');
    expect(field<HTMLSelectElement>('tax').value).toBe('');
  });

  it('explains a parent below the category itself, and shows a trace id', async () => {
    await edit(2);
    await type('name', 'Mine');
    button('Save').click();
    put().flush({ error: 'cycle' }, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(alertText()).toContain('subcategories');

    button('Save').click();
    put().flush('boom', serverError(TRACE_ID_A));
    await settle();
    expect(alertText()).toContain(TRACE_ID_A);
    expect(button('Save').disabled).toBe(false);
  });

  it('asks before another category replaces unsaved input, and keeps it in a closed panel', async () => {
    await edit(2);
    await type('name', 'Mine');
    const left: Promise<boolean> = editor.activate(4);
    await settle();
    button('Keep editing', document).click();
    await expect(left).resolves.toBe(false);

    fixture.destroy();
    show();
    await settle();
    expect(field('name').value).toBe('Mine');
  });

  it('does not take a category for changed while the tax tags are on their way', async () => {
    await edit(4);
    expect(editor.state()?.changed()).toBe(false);
  });

  it('turns the transactions to what the pattern matches once the form is changed', async () => {
    const panel = TestBed.createComponent(CategoryTransactionsPanelComponent);
    const text = (): string => (panel.nativeElement as HTMLElement).textContent ?? '';
    await edit(4);
    httpMock.expectOne('/api/settings/date-presets').flush([]);
    await settle();
    panel.detectChanges();
    expect(panel.nativeElement.querySelector('app-recent-panel')).not.toBeNull();

    await type('pattern', 'bakery');
    await new Promise((resolve) => setTimeout(resolve, 320));
    panel.detectChanges();
    expect(text()).toContain('1 matching');
    expect(text()).toContain('Claimed first by Living / Food');
    button('In this category', panel.nativeElement as HTMLElement).click();
    panel.detectChanges();
    expect(panel.nativeElement.querySelector('app-category-matches')).toBeNull();
    panel.destroy();
  });

  describe('roles', () => {
    function fieldset(): HTMLFieldSetElement {
      const found: HTMLFieldSetElement | null = root.querySelector('fieldset');
      if (found === null) throw new Error('no form');
      return found;
    }

    it('shows a viewer the category without anything to change it', async () => {
      meStub().role.set('viewer');
      await edit(2);

      expect(field('name').value).toBe('Food');
      expect(fieldset().disabled).toBe(true);
      expect(root.querySelector('.category-panel__actions')).toBeNull();
      expect(root.textContent).toContain('Read only');
    });

    it.each(['editor', 'owner'] as const)('lets an %s change it', async (role) => {
      meStub().role.set(role);
      await edit(2);

      expect(fieldset().disabled).toBe(false);
      expect(root.querySelector('.category-panel__actions')).not.toBeNull();
      expect(root.textContent).not.toContain('Read only');
    });

    it('drops the input when the role is taken away, so it can be left', async () => {
      await edit(2);
      await type('name', 'Changed');

      meStub().role.set('viewer');
      await settle();

      expect(field('name').value).toBe('Food');
      expect(await editor.activate(1)).toBe(true);
      expect(document.querySelector('app-unsaved-dialog')).toBeNull();
    });
  });
});
