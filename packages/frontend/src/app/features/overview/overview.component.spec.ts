import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  account,
  transaction,
  transactionsResponse,
} from '../transactions/testing/transaction-fixture';
import { OverviewComponent } from './overview.component';
import { TRACE_ID_A, serverError } from '../../core/utils/testing/traced-response';

describe('OverviewComponent', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':locale', component: OverviewComponent }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    httpMock.verify();
  });

  function flushData(): void {
    httpMock.expectOne('/api/accounts').flush([account()]);
    httpMock.expectOne('/api/transactions').flush(transactionsResponse([transaction()]));
    httpMock.expectOne('/api/categories').flush([]);
  }

  it('should create and load data', async () => {
    const component = await harness.navigateByUrl('/en', OverviewComponent);
    flushData();
    harness.detectChanges();
    await harness.fixture.whenStable();
    expect(component).toBeTruthy();
  });

  it('should render loading state initially', async () => {
    await harness.navigateByUrl('/en', OverviewComponent);
    const root: HTMLElement = harness.routeNativeElement as HTMLElement;
    const loadingText = root.querySelector('.status-text');
    expect(loadingText?.textContent).toBeTruthy();
    flushData();
  });

  it('should render overview sections after data loads', async () => {
    await harness.navigateByUrl('/en', OverviewComponent);
    flushData();
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
    const root: HTMLElement = harness.routeNativeElement as HTMLElement;
    const sections = root.querySelectorAll('.overview__section');
    expect(sections.length).toBeGreaterThan(0);
  });

  it.each([TRACE_ID_A, undefined])(
    'shows the trace id of a failed load exactly when answered (%s)',
    async (traceId: string | undefined) => {
      await harness.navigateByUrl('/en', OverviewComponent);
      httpMock.expectOne('/api/accounts').flush([]);
      httpMock.expectOne('/api/transactions').flush(transactionsResponse([]));
      httpMock.expectOne('/api/categories').flush('boom', serverError(traceId));
      harness.detectChanges();

      const root: HTMLElement = harness.routeNativeElement as HTMLElement;
      expect(root.querySelector('.status-text--error')).not.toBeNull();
      expect(root.querySelector('.trace-id__value')?.textContent ?? undefined).toBe(traceId);
    },
  );
});
