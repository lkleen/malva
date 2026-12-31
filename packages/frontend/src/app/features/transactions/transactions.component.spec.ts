import { Dialog } from '@angular/cdk/dialog';
import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { FilterStore } from '../../core/finance/filter.store';
import { SelectionStore } from '../../core/finance/selection.store';
import { categoryRow } from '../../core/utils/testing/category-row-fixture';
import { installMutationObserverMock } from '../../core/utils/testing/mutation-observer-mock';
import { TRACE_ID_A, serverError } from '../../core/utils/testing/traced-response';
import { DockingStylesheet } from '../../shared/docking/docking-stylesheet.service';
import { account, transaction, transactionsResponse } from './testing/transaction-fixture';
import { TRANSACTIONS_ROUTES } from './transactions.routes';
import { provideMe } from '../panels/testing/me-stub';

/** Without a layout engine the view has no width, so its panels show one at a time. */
describe('TransactionsComponent', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let root: HTMLElement;

  beforeEach(async () => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: ':locale/transactions', children: TRANSACTIONS_ROUTES },
          { path: ':locale/overview', children: [] },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideMe(),
        { provide: DockingStylesheet, useValue: { load: (): Promise<void> => Promise.resolve() } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    httpMock.verify();
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    harness.detectChanges();
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 50));
    harness.detectChanges();
  }

  async function open(url: string, options: { fail?: boolean } = {}): Promise<void> {
    await harness.navigateByUrl(url);
    harness.detectChanges();
    httpMock.expectOne('/api/settings/date-presets').flush([]);
    httpMock.expectOne('/api/settings/table-densities').flush({ 'transactions-list': 'compact' });
    httpMock.expectOne('/api/accounts').flush([account({ id: 1 }), account({ id: 2 })]);
    httpMock.expectOne('/api/categories').flush([categoryRow({ id: 1, name: 'Food' })]);
    const request = httpMock.expectOne('/api/transactions');
    if (options.fail) request.flush('boom', serverError(TRACE_ID_A));
    else request.flush(transactionsResponse([transaction({ id: 1 }), transaction({ id: 2 })]));
    await settle();
    root = harness.routeNativeElement as HTMLElement;
  }

  function button(label: string, parent: ParentNode = root): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      parent.querySelectorAll<HTMLButtonElement>('button'),
    ).find((el) => el.textContent?.trim().startsWith(label));
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  it('shows the table with the toolbar and offers its panels', async () => {
    await open('/en/transactions');
    expect(root.querySelector('h1')?.textContent).toBe('Transactions');
    expect(root.querySelector('app-transactions-list app-data-table')?.className).toContain(
      'table-density-compact',
    );
    button('Panels').click();
    harness.detectChanges();
    expect(
      Array.from(document.querySelectorAll('.docking-menu__item')).map((el) =>
        el.textContent?.trim(),
      ),
    ).toEqual(['Accounts', 'Categories', 'Transaction', 'History']);
  });

  it.each(['list', 'categories'])('leads the old address %s to the view', async (path) => {
    await open(`/en/transactions/${path}`);
    expect(TestBed.inject(Location).path()).toBe('/en/transactions');
  });

  it('shows filters set in a panel and takes them off', async () => {
    await open('/en/transactions');
    expect(root.querySelector('.toolbar-control--filter')).toBeNull();
    const filter: FilterStore = TestBed.inject(FilterStore);
    filter.excludedAccountIds.set(new Set([2]));
    filter.category.set(1);
    harness.detectChanges();
    expect(root.querySelectorAll('.toolbar-control--filter').length).toBe(2);
    button('Food').click();
    button('Checking').click();
    harness.detectChanges();
    expect(filter.category()).toBeNull();
    expect(filter.excludedAccountIds().size).toBe(0);
    expect(root.querySelector('.toolbar-control--filter')).toBeNull();
  });

  it('opens the export with the list and the report by category', async () => {
    await open('/en/transactions');
    button('Export…').click();
    httpMock.expectOne('/api/tax-tags').flush([]);
    httpMock.expectOne('/api/tax-sections').flush([]);
    // Only a tick: the preview's debounce would generate a real PDF.
    TestBed.inject(ApplicationRef).tick();
    const dialog: HTMLElement | null = document.querySelector('app-export-dialog');
    if (!dialog) throw new Error('export dialog not rendered');
    expect(button('List', dialog).getAttribute('aria-pressed')).toBe('true');
    expect(button('By category', dialog)).toBeTruthy();
  });

  it('asks before the page is left with unsaved input', async () => {
    await open('/en/transactions');
    root.querySelector<HTMLElement>('tbody tr')?.click();
    await settle();
    button('Panels').click();
    harness.detectChanges();
    button('Transaction', document).click();
    await settle();
    const comment: HTMLTextAreaElement | null = root.querySelector('textarea');
    if (!comment) throw new Error('comment not rendered');
    comment.value = 'New';
    comment.dispatchEvent(new Event('input'));

    // Not `settle()`: the fixture is not stable while the navigation waits for the answer.
    const ask = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      harness.detectChanges();
    };
    const leaving: Promise<boolean> = TestBed.inject(Router).navigateByUrl('/en/overview');
    await ask();
    button('Keep editing', document).click();
    await expect(leaving).resolves.toBe(false);
    expect(TestBed.inject(Location).path()).toBe('/en/transactions');

    const again: Promise<boolean> = TestBed.inject(Router).navigateByUrl('/en/overview');
    await ask();
    button('Discard', document).click();
    await expect(again).resolves.toBe(true);
  });

  it('forgets the ticks when it is left', async () => {
    await open('/en/transactions');
    const selection: SelectionStore = TestBed.inject(SelectionStore);
    selection.tickedIds.set(new Set([1, 2]));
    await TestBed.inject(Router).navigateByUrl('/en/overview');
    expect(selection.tickedIds().size).toBe(0);
  });

  it('shows the trace id of a failed load', async () => {
    await open('/en/transactions', { fail: true });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(TRACE_ID_A);
  });
});
