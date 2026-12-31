import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { FinanceStore } from '../../core/finance/finance.store';
import { MeService } from '../../core/services/me.service';
import { categoryRow } from '../../core/utils/testing/category-row-fixture';
import { serverError } from '../../core/utils/testing/traced-response';
import { bankConnection } from '../bank-connections/bank-connections.fixture';
import { BankSyncs } from '../bank-connections/bank-syncs.service';
import {
  account,
  transaction,
  transactionsResponse,
} from '../transactions/testing/transaction-fixture';
import { StatusFooterComponent } from './status-footer.component';
import type { Role } from '@malva/shared/contracts/user';

describe('StatusFooterComponent', () => {
  let fixture: ComponentFixture<StatusFooterComponent>;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [StatusFooterComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', children: [] }]),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(StatusFooterComponent);
    httpMock.expectOne('/api/settings/date-presets').flush([]);
    fixture.detectChanges();
  });

  afterEach(() => httpMock.verify());

  function text(): string {
    return ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  function signIn(me: { database?: string; dataSource?: string; role?: Role | null } = {}): void {
    TestBed.inject(MeService).load().subscribe();
    httpMock.expectOne('/api/me').flush({
      user: 'jane',
      database: 'configured',
      dataSource: 'postgres',
      role: 'owner',
      accessRequested: false,
      ...me,
    });
    fixture.detectChanges();
  }

  function answerConnections(connections: BankConnection[]): void {
    httpMock.expectOne('/api/bank-connections').flush(connections);
    fixture.detectChanges();
  }

  it('stays empty until the database is set up, and asks for nothing', () => {
    signIn({ database: 'unconfigured' });
    expect(text()).toBe('');
  });

  it('shows the figures once a page has loaded the data', () => {
    signIn();
    answerConnections([
      bankConnection({ last_sync_at: new Date().toISOString(), last_sync_status: 'ok' }),
    ]);
    expect(text()).toBe('Bank accounts synced');

    TestBed.inject(FinanceStore).refresh();
    httpMock.expectOne('/api/accounts').flush([account({ id: 1 })]);
    httpMock
      .expectOne('/api/categories')
      .flush([categoryRow({ id: 9, name: 'Transfers', pattern: null, skip_in_reports: true })]);
    httpMock
      .expectOne('/api/transactions')
      .flush(
        transactionsResponse([
          transaction({ id: 1, amount: 1500, category_id: null }),
          transaction({ id: 2, amount: -200.5, category_id: null }),
          transaction({ id: 3, amount: -1000, category_id: 9 }),
        ]),
      );
    fixture.detectChanges();

    const figures: (string | undefined)[] = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.status-footer > span'),
    )
      .slice(0, 4)
      .map((el: Element) => el.textContent?.trim());
    expect(figures).toEqual([
      '3 transactions',
      'Income 1,500.00',
      'Expenses 200.50',
      'without skipped categories',
    ]);
  });

  it('names the bank that needs a TAN and lets the user enter it from any page', () => {
    signIn();
    const connection: BankConnection = bankConnection({ paused_reason: 'tan-required' });
    answerConnections([connection]);

    const button: HTMLButtonElement | null = (fixture.nativeElement as HTMLElement).querySelector(
      'button',
    );
    expect(button?.textContent?.trim()).toBe('Testbank: TAN needed');
    expect(button?.className).toContain('--urgent');
    button?.click();
    expect(TestBed.inject(BankSyncs).current()).toMatchObject({ connection, start: true });
  });

  it('leads to the accounts for everything else', () => {
    signIn();
    answerConnections([bankConnection({ paused_reason: 'pin-rejected' })]);
    const link: HTMLAnchorElement | null = (fixture.nativeElement as HTMLElement).querySelector(
      'a',
    );
    expect(link?.textContent?.trim()).toBe('Testbank: login rejected');
    expect(link?.className).toContain('--urgent');
    expect(link?.getAttribute('href')).toBe('/en/accounts');
  });

  it('says when the status is not available and asks again on the next page', async () => {
    signIn();
    httpMock.expectOne('/api/bank-connections').flush('x', serverError());
    fixture.detectChanges();
    expect(text()).toBe('Bank status not available');

    await TestBed.inject(Router).navigateByUrl('/en/overview');
    answerConnections([]);
    expect(text()).toBe('No bank connection');

    // The accounts page loads the connections itself.
    await TestBed.inject(Router).navigateByUrl('/en/accounts');
    httpMock.expectNone('/api/bank-connections');
  });

  it('shows the demo badge instead of a bank status', () => {
    signIn({ dataSource: 'demo' });
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="status"]')).not.toBeNull();
    expect(text()).toContain('Demo');
  });

  it('asks for nothing without a role', () => {
    signIn({ role: null });
    expect(text()).toBe('');
  });

  it('gives a viewer a link instead of the TAN button', () => {
    signIn({ role: 'viewer' });
    answerConnections([bankConnection({ paused_reason: 'tan-required' })]);

    const root: HTMLElement = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('button')).toBeNull();
    expect(root.querySelector('a')?.textContent?.trim()).toBe('Testbank: TAN needed');
  });
});
