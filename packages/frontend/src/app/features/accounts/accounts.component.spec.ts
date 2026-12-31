import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { SelectionStore } from '../../core/finance/selection.store';
import { installMutationObserverMock } from '../../core/utils/testing/mutation-observer-mock';
import { DockingStylesheet } from '../../shared/docking/docking-stylesheet.service';
import {
  account,
  transaction,
  transactionsResponse,
} from '../transactions/testing/transaction-fixture';
import { ACCOUNTS_ROUTES } from './accounts.routes';
import { meStub, provideMe } from '../panels/testing/me-stub';

/** Without a layout engine the view has no width, so its panels show one at a time. */
describe('AccountsComponent', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let root: HTMLElement;

  beforeEach(async () => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':locale/accounts', children: ACCOUNTS_ROUTES }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideMe(),
        { provide: DockingStylesheet, useValue: { load: (): Promise<void> => Promise.resolve() } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/en/accounts');
    harness.detectChanges();
    httpMock.expectOne('/api/settings/date-presets').flush([]);
    httpMock
      .expectOne('/api/accounts')
      .flush([
        account({ id: 1, label: 'Giro', iban: 'DE01' }),
        account({ id: 2, label: 'Savings' }),
      ]);
    httpMock.expectOne('/api/categories').flush([]);
    httpMock
      .expectOne('/api/transactions')
      .flush(
        transactionsResponse([
          transaction({ id: 1, account_id: 1, counterparty_name: 'Bakery', category_id: null }),
          transaction({ id: 2, account_id: 2, counterparty_name: 'Interest', category_id: null }),
        ]),
      );
    httpMock.expectOne('/api/bank-connections').flush([]);
    await settle();
    root = harness.routeNativeElement as HTMLElement;
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
    httpMock.verify();
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    harness.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 30));
    harness.detectChanges();
  }

  function button(label: string, parent: ParentNode = root): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      parent.querySelectorAll<HTMLButtonElement>('button'),
    ).find((el) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  async function show(panel: string): Promise<void> {
    button('Panels').click();
    await settle();
    button(panel, document.querySelector('.cdk-overlay-container') as HTMLElement).click();
    await settle();
  }

  it('shows the details of the chosen account', async () => {
    button('Giro').click();
    await settle();
    await show('Account details');
    expect(root.querySelector('app-account-panel')?.textContent).toContain('DE01');
  });

  it('lists the transactions of the chosen account, else of all', async () => {
    await show('Recent transactions');
    const panel = (): string => root.querySelector('app-recent-panel')?.textContent ?? '';
    expect(panel()).toContain('Bakery');
    expect(panel()).toContain('Interest');

    TestBed.inject(SelectionStore).accountId.set(1);
    await settle();
    expect(panel()).toContain('Giro');
    expect(panel()).toContain('Bakery');
    expect(panel()).not.toContain('Interest');
  });

  it('opens the wizard to add a bank connection', async () => {
    button('Add bank connection').click();
    await settle();
    expect(document.querySelector('app-setup-wizard')).not.toBeNull();
    httpMock.expectOne('/api/accounts').flush([]);
  });

  it.each(['editor', 'viewer'] as const)('offers no bank connection to a %s', async (role) => {
    meStub().role.set(role);
    await settle();
    expect(root.textContent).toContain('Giro');
    expect(root.textContent).not.toContain('Add bank connection');
  });

  it('offers no bank connection in demo mode', async () => {
    meStub().isDemo.set(true);
    await settle();
    expect(root.textContent).not.toContain('Add bank connection');
  });
});
