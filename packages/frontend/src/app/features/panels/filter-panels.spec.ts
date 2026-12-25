import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { categoryRow } from '../../core/utils/testing/category-row-fixture';
import {
  account,
  transaction,
  transactionsResponse,
} from '../transactions/testing/transaction-fixture';
import { AccountsPanelComponent } from './accounts-panel/accounts-panel.component';
import { CategoriesPanelComponent } from './categories-panel/categories-panel.component';
import { HistoryPanelComponent } from './history-panel/history-panel.component';

/** The panels that show and set the shared filters. */
describe('filter panels', () => {
  let filter: FilterStore;
  let root: HTMLElement;
  let fixture: ComponentFixture<unknown>;

  async function show(component: Type<unknown>): Promise<void> {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const httpMock: HttpTestingController = TestBed.inject(HttpTestingController);
    filter = TestBed.inject(FilterStore);
    fixture = TestBed.createComponent(component);
    root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    TestBed.inject(FinanceStore).refresh();
    httpMock.expectOne('/api/settings/date-presets').flush([]);
    httpMock
      .expectOne('/api/accounts')
      .flush([
        account({ id: 1, label: 'Checking', balance: 100, iban: 'DE01' }),
        account({ id: 2, label: 'Savings', balance: 50 }),
        account({ id: 3, label: 'Dollars', balance: 7, currency: 'USD' }),
      ]);
    httpMock
      .expectOne('/api/categories')
      .flush([
        categoryRow({ id: 1, name: 'Living', color: '#112233' }),
        categoryRow({ id: 2, name: 'Rent', parent_id: 1 }),
        categoryRow({ id: 3, name: 'Transfers', skip_in_reports: true }),
        categoryRow({ id: 4, name: 'Broken', pattern: '(', is_regex: true }),
      ]);
    httpMock
      .expectOne('/api/transactions')
      .flush(
        transactionsResponse([
          transaction({ id: 1, amount: -10, category_id: 1, booking_date: '2026-10-05' }),
          transaction({ id: 2, amount: -20, category_id: 2, booking_date: '2026-11-05' }),
          transaction({ id: 3, amount: -500, category_id: 3, booking_date: '2026-11-06' }),
          transaction({ id: 4, amount: 70, account_id: 2, booking_date: '2026-11-07' }),
        ]),
      );
    fixture.detectChanges();
  }

  afterEach(() => fixture.destroy());

  /** The texts of the matching elements, with a space between their parts as on screen. */
  function texts(selector: string): string[] {
    const partsOf = (node: Node): string =>
      node.nodeType === Node.TEXT_NODE
        ? (node.textContent ?? '')
        : Array.from(node.childNodes).map(partsOf).join(' ');
    return Array.from(root.querySelectorAll(selector)).map((el: Element): string =>
      partsOf(el).replace(/\s+/g, ' ').trim(),
    );
  }

  describe('accounts', () => {
    function boxes(): HTMLInputElement[] {
      return Array.from(root.querySelectorAll<HTMLInputElement>('input'));
    }

    function click(index: number): void {
      boxes()[index].click();
      fixture.detectChanges();
    }

    beforeEach(() => show(AccountsPanelComponent));

    it('lists the accounts with balances, all ticked, and a total per currency', () => {
      expect(texts('.accounts-panel__item')).toEqual([
        'All accounts',
        'Checking 100.00 EUR',
        'Savings 50.00 EUR',
        'Dollars 7.00 USD',
      ]);
      expect(boxes().every((box) => box.checked)).toBe(true);
      expect(texts('.accounts-panel__total')).toEqual([
        'Total balance 150.00 EUR',
        'Total balance 7.00 USD',
      ]);
    });

    it('leaves an account out and totals the others', () => {
      click(2);
      expect([...filter.excludedAccountIds()]).toEqual([2]);
      expect(boxes()[0].indeterminate).toBe(true);
      expect(texts('.accounts-panel__total')[0]).toBe('Balance of the selection 100.00 EUR');
      click(2);
      expect(filter.excludedAccountIds().size).toBe(0);
    });

    it('takes all or none with the first checkbox', () => {
      click(0);
      expect(filter.excludedAccountIds().size).toBe(3);
      click(1);
      click(0);
      expect(filter.excludedAccountIds().size).toBe(0);
    });
  });

  describe('categories', () => {
    beforeEach(() => show(CategoriesPanelComponent));

    function category(name: string): HTMLButtonElement {
      const found: HTMLButtonElement | undefined = Array.from(
        root.querySelectorAll<HTMLButtonElement>('.categories-panel__category'),
      ).find((el) => el.textContent?.includes(name));
      if (!found) throw new Error(`category "${name}" not shown`);
      return found;
    }

    it('shows sums with subcategories, folded, also of categories skipped in reports', () => {
      expect(texts('.categories-panel__category')).toEqual([
        'Living -30.00',
        'Transfers -500.00',
        'Uncategorised 70.00',
      ]);
      const toggle: HTMLButtonElement | null = root.querySelector(
        '[aria-label="Subcategories of Living"]',
      );
      toggle?.click();
      fixture.detectChanges();
      expect(toggle?.getAttribute('aria-expanded')).toBe('true');
      expect(texts('.categories-panel__category')[1]).toBe('Rent -20.00');
    });

    it('follows the period and the accounts, but not the search', () => {
      filter.setRange({ from: '2026-11-01', to: '2026-11-30' });
      filter.excludedAccountIds.set(new Set([2]));
      filter.searchInput.set('nothing like it');
      fixture.detectChanges();
      expect(texts('.categories-panel__category')).toEqual(['Living -20.00', 'Transfers -500.00']);
    });

    it('filters by a category and takes the filter off again', () => {
      category('Living').click();
      fixture.detectChanges();
      expect(filter.category()).toBe(1);
      expect(category('Living').getAttribute('aria-pressed')).toBe('true');
      category('Living').click();
      expect(filter.category()).toBeNull();
      category('Uncategorised').click();
      expect(filter.category()).toBe('none');
    });

    it('names the categories whose pattern is not valid', () => {
      expect(texts('[role="status"]')[0]).toContain('Broken');
    });
  });

  describe('history', () => {
    beforeEach(() => show(HistoryPanelComponent));

    function bar(name: string): HTMLButtonElement {
      const found: HTMLButtonElement | null = root.querySelector(`button[aria-label^="${name}"]`);
      if (!found) throw new Error(`no bar for ${name}`);
      return found;
    }

    it('shows the figures of the month pointed at, without what is skipped in reports', () => {
      filter.setRange({ from: '2026-10-01', to: '2026-11-30' });
      fixture.detectChanges();
      expect(texts('.history-panel__figures')[0]).toBe('November 2026 Income 70.00 Expenses 20.00');
      bar('October 2026').dispatchEvent(new Event('mouseenter'));
      fixture.detectChanges();
      expect(texts('.history-panel__figures')[0]).toBe('October 2026 Income 0.00 Expenses 10.00');
      expect(bar('November 2026').getAttribute('aria-label')).toBe(
        'November 2026: income 70.00, expenses 20.00',
      );
    });

    it('follows the accounts and shows a skipped category when it is chosen', () => {
      filter.excludedAccountIds.set(new Set([2]));
      fixture.detectChanges();
      expect(bar('November 2026').getAttribute('aria-label')).toContain('income 0.00');
      filter.category.set(3);
      fixture.detectChanges();
      expect(bar('November 2026').getAttribute('aria-label')).toContain('expenses 500.00');
    });

    it('is reached with Tab once and moves with the arrow keys', () => {
      filter.setRange({ from: '2026-10-01', to: '2026-11-30' });
      fixture.detectChanges();
      expect(root.querySelectorAll('button[tabindex="0"]').length).toBe(1);
      bar('November 2026').focus();
      bar('November 2026').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(bar('October 2026'));
    });
  });
});
