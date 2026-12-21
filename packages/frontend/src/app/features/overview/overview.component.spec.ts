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
    const component: OverviewComponent = await harness.navigateByUrl('/en', OverviewComponent);
    flushData();
    harness.detectChanges();
    await harness.fixture.whenStable();
    expect(component).toBeTruthy();
  });

  it('should render loading state initially', async () => {
    await harness.navigateByUrl('/en', OverviewComponent);
    const root: HTMLElement = harness.routeNativeElement as HTMLElement;
    const loadingText: Element | null = root.querySelector('.status-text');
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
    const sections: NodeListOf<Element> = root.querySelectorAll('.overview__section');
    expect(sections.length).toBeGreaterThan(0);
  });
});
