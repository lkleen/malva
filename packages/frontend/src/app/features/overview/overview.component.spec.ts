import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { Type } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { FilterStore } from '../../core/finance/filter.store';
import { FinanceStore } from '../../core/finance/finance.store';
import { SelectionStore } from '../../core/finance/selection.store';
import { TRACE_ID_A, serverError } from '../../core/utils/testing/traced-response';
import { DockingStylesheet } from '../../shared/docking/docking-stylesheet.service';
import { RECENT_COUNT, RecentPanelComponent } from '../panels/recent-panel/recent-panel.component';
import { PANEL_SCOPE, type PanelScope } from '../panels/panel-scope';
import {
  account,
  transaction,
  transactionsResponse,
} from '../transactions/testing/transaction-fixture';
import { BalancesPanelComponent } from './balances-panel/balances-panel.component';
import { OverviewComponent } from './overview.component';

describe('overview', () => {
  let httpMock: HttpTestingController;
  let fixture: ComponentFixture<unknown>;
  let root: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DockingStylesheet, useValue: { load: (): Promise<void> => Promise.resolve() } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
  });

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();
  }

  function create(component: Type<unknown>): void {
    fixture = TestBed.createComponent(component);
    root = fixture.nativeElement as HTMLElement;
  }

  function answer(transactions: TransactionRow[]): void {
    httpMock
      .expectOne('/api/accounts')
      .flush([
        account({ id: 1, label: 'Giro', balance: 100, bank_connection_id: 5 }),
        account({ id: 2, label: 'Depot', balance: null }),
      ]);
    httpMock.expectOne('/api/transactions').flush(transactionsResponse(transactions));
    httpMock.expectOne('/api/categories').flush([]);
  }

  function presets(from = '2026-01-01', to = '2026-12-31'): void {
    httpMock
      .expectOne('/api/settings/date-presets')
      .flush([{ id: 'a', name: 'My year', kind: 'fixed', from, to }]);
  }

  function text(selector: string): string {
    return root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  describe('OverviewComponent', () => {
    beforeEach(async () => {
      create(OverviewComponent);
      await settle();
    });

    it('sums what was booked in the shared period, not what was valued in it', async () => {
      answer([
        transaction({ id: 1, amount: 700, booking_date: '2026-01-02', value_date: '2025-12-31' }),
        transaction({ id: 2, amount: 50, booking_date: '2025-12-31', value_date: '2026-01-02' }),
      ]);
      await settle();
      // Until the period is known the figures would be those of all dates.
      expect(root.querySelector('.cockpit')).toBeNull();
      presets();
      await settle();

      expect(text('.cockpit__total')).toBe('100.00 EUR');
      expect(root.textContent).toContain('1 account without a balance is not included');
      expect(root.textContent).toContain('Income, My year');
      expect(text('.cockpit__figure--income')).toBe('700.00');
      TestBed.inject(FilterStore).setRange({ from: '2025-01-01', to: '2025-12-31' });
      await settle();
      expect(text('.cockpit__figure--income')).toBe('50.00');
    });

    it('is about all accounts, whatever is filtered elsewhere', async () => {
      presets();
      answer([transaction({ id: 1, account_id: 1, amount: -30, category_id: null })]);
      TestBed.inject(FilterStore).excludedAccountIds.set(new Set([1]));
      await settle();
      expect(text('.cockpit__figure--expenses')).toBe('30.00');
      const scope: PanelScope = fixture.debugElement.injector.get(PANEL_SCOPE);
      expect(scope.excludedAccountIds().size).toBe(0);
    });

    it('compares the largest expense categories with bars', async () => {
      presets();
      answer([transaction({ id: 1, amount: -30, category_id: null })]);
      await settle();
      expect(text('.cockpit__category')).toBe('Uncategorised30.00');
      expect(root.querySelector<HTMLElement>('.cockpit__bar')?.style.inlineSize).toBe('100%');
    });

    it.each([TRACE_ID_A, undefined])(
      'shows the trace id of a failed load exactly when answered (%s)',
      async (traceId: string | undefined) => {
        presets();
        httpMock.expectOne('/api/accounts').flush([]);
        httpMock.expectOne('/api/transactions').flush(transactionsResponse([]));
        httpMock.expectOne('/api/categories').flush('boom', serverError(traceId));
        await settle();
        expect(root.querySelector('.cockpit__status--error')).not.toBeNull();
        expect(root.querySelector('.trace-id__value')?.textContent ?? undefined).toBe(traceId);
      },
    );
  });

  describe('BalancesPanelComponent', () => {
    it('leads from an account to its details', async () => {
      create(BalancesPanelComponent);
      TestBed.inject(FinanceStore).refresh();
      answer([]);
      await settle();
      expect(text('.balances-panel')).toContain('100.00 EUR');
      const link: HTMLAnchorElement | null = root.querySelector('a');
      expect(link?.getAttribute('href')).toBe('/en/accounts');
      link?.click();
      expect(TestBed.inject(SelectionStore).accountId()).toBe(1);
      expect(TestBed.inject(SelectionStore).connectionId()).toBe(5);
    });
  });

  describe('RecentPanelComponent', () => {
    beforeEach(async () => {
      create(RecentPanelComponent);
      TestBed.inject(FinanceStore).refresh();
      presets();
      answer([
        transaction({ id: 1, account_id: 1, counterparty_name: 'Old', booking_date: '2026-02-01' }),
        transaction({ id: 2, account_id: 2, counterparty_name: ' ', purpose: 'New' }),
        transaction({ id: 3, booking_date: '2025-02-01' }),
      ]);
      await settle();
    });

    function names(): string[] {
      return Array.from(root.querySelectorAll('.recent-panel__name')).map(
        (el: Element): string => el.textContent?.trim() ?? '',
      );
    }

    it('lists the latest of the period, named by purpose when there is no counterparty', () => {
      expect(names()).toEqual(['New', 'Old']);
      expect(RECENT_COUNT).toBeGreaterThan(10);
    });

    it('opens a transaction in the transactions view', () => {
      const link: HTMLAnchorElement | null = root.querySelector('.recent-panel__item');
      expect(link?.getAttribute('href')).toBe('/en/transactions');
      link?.click();
      expect(TestBed.inject(SelectionStore).transactionId()).toBe(2);
    });

    it('takes its accounts along to all transactions', () => {
      const filter: FilterStore = TestBed.inject(FilterStore);
      filter.excludedAccountIds.set(new Set([2]));
      root.querySelector<HTMLAnchorElement>('.recent-panel__all')?.click();
      expect([...filter.excludedAccountIds()]).toEqual([2]);
    });

    it('is narrowed down by the category of the view, too', async () => {
      const filter: FilterStore = TestBed.inject(FilterStore);
      filter.category.set('none');
      await settle();
      expect(names()).toEqual(['New', 'Old']);
      filter.category.set(99);
      await settle();
      expect(names()).toEqual([]);
    });
  });
});
