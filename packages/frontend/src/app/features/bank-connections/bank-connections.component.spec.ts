import { Dialog } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { SelectionStore } from '../../core/finance/selection.store';
import { installMutationObserverMock } from '../../core/utils/testing/mutation-observer-mock';
import { TRACE_ID_A, serverError } from '../../core/utils/testing/traced-response';
import { DockingStylesheet } from '../../shared/docking/docking-stylesheet.service';
import { ConnectionEditor } from '../panels/connection-panel/connection-editor';
import { meStub, provideMe } from '../panels/testing/me-stub';
import { account } from '../transactions/testing/transaction-fixture';
import { bankConnection, syncState } from './bank-connections.fixture';
import { BANK_CONNECTIONS_ROUTES } from './bank-connections.routes';
import { BankConnectionsService } from './bank-connections.service';
import { SetupWizardComponent } from './setup-wizard/setup-wizard.component';

const FIRST: BankConnection = bankConnection({ id: 3, sync_interval: 'off' });
const SECOND: BankConnection = bankConnection({ id: 4, bank_name: 'Other Bank' });
const LINK = '/en/bank-connections?connection=4&panel=sync';

/** Without a layout engine the view has no width, so its panels show one at a time. */
describe('BankConnectionsComponent', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let root: HTMLElement;
  let selection: SelectionStore;

  beforeEach(() => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: ':locale/bank-connections', children: BANK_CONNECTIONS_ROUTES },
          { path: '**', children: [] },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideMe(),
        { provide: DockingStylesheet, useValue: { load: (): Promise<void> => Promise.resolve() } },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    selection = TestBed.inject(SelectionStore);
  });

  afterEach(() => TestBed.inject(Dialog).closeAll());

  async function settle(): Promise<void> {
    harness.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 30));
    harness.detectChanges();
  }

  async function open(url: string = '/en/bank-connections'): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    harness.detectChanges();
    root = harness.routeNativeElement as HTMLElement;
  }

  async function answer(connections: BankConnection[] = [FIRST, SECOND]): Promise<void> {
    httpMock.expectOne('/api/bank-connections').flush(connections);
    answerFinance();
    await settle();
  }

  function answerFinance(): void {
    httpMock
      .expectOne('/api/accounts')
      .flush([
        account({ id: 1, bank_connection_id: 3 }),
        account({ id: 2, bank_connection_id: 4 }),
        account({ id: 5, bank_connection_id: 4 }),
      ]);
    httpMock.expectOne('/api/categories').flush([]);
    httpMock.expectOne('/api/transactions').flush({ columns: [], rows: [] });
  }

  function sync(id: number, method: 'GET' | 'POST') {
    return httpMock.expectOne(
      (r) => r.method === method && r.url === `/api/bank-connections/${id}/sync`,
    );
  }

  function button(label: string, parent: ParentNode = root): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      parent.querySelectorAll<HTMLButtonElement>('button'),
    ).find((el) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  function cards(): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>('.connection-card'));
  }

  function editor(): ConnectionEditor {
    return harness.fixture.debugElement
      .query(By.css('app-bank-connections'))
      .injector.get(ConnectionEditor);
  }

  it('lists the connections and chooses one on a click', async () => {
    await open();
    await answer();

    expect(cards()).toHaveLength(2);
    expect(cards()[0].textContent).toContain('User ID jane · 1 account · Auto sync off');
    expect(cards()[1].textContent).toContain('User ID jane · 2 accounts · Daily');

    button('Testbank').click();
    await settle();
    expect(selection.connectionId()).toBe(3);
    expect(cards()[0].className).toContain('--chosen');
    sync(3, 'GET').flush(syncState());
    await settle();
    expect(cards()[0].textContent).toContain('Syncing');
    expect(button('Sync now', cards()[0]).disabled).toBe(true);
  });

  it('opens with the first connection, or with the one chosen before', async () => {
    await open();
    await answer();
    expect(selection.connectionId()).toBe(3);
    sync(3, 'GET');

    await harness.navigateByUrl('/en/elsewhere');
    selection.connectionId.set(4);
    await harness.navigateByUrl('/en/bank-connections');
    await settle();
    expect(selection.connectionId()).toBe(4);
  });

  it('chooses the connection, shows the panel and starts on "Sync now"', async () => {
    await open();
    await answer();
    button('Sync now', cards()[1]).click();
    await settle();

    expect(selection.connectionId()).toBe(4);
    expect(root.querySelector('app-sync-panel')?.textContent).toContain('Other Bank');
    expect(sync(4, 'POST').request.body).toEqual({});
  });

  it('keeps the notice and the actions of a paused connection', async () => {
    await open();
    await answer([
      { ...FIRST, paused_reason: 'consent-expired' },
      { ...SECOND, paused_reason: 'pin-rejected' },
    ]);
    expect(cards()[0].textContent).toContain('The bank needs a new TAN');
    expect(cards()[1].textContent).toContain('The bank rejected the login');

    button('Enter TAN').click();
    await settle();
    expect(root.querySelector('app-sync-panel')).not.toBeNull();
    sync(3, 'POST');
  });

  it('opens the PIN of a connection whose login was rejected', async () => {
    await open();
    await answer([{ ...SECOND, paused_reason: 'pin-rejected' }]);
    button('Change PIN').click();
    await settle();
    await settle(); // The panel first, then the field in it.
    expect(root.querySelector('app-connection-panel input[type=password]')).not.toBeNull();
  });

  it.each([
    ['viewer', false, false],
    ['editor', true, false],
    ['owner', true, true],
  ] as const)('offers a %s what the role allows', async (role, syncs, owns) => {
    meStub().role.set(role);
    await open();
    await answer([
      { ...FIRST, paused_reason: 'pin-rejected' },
      { ...SECOND, paused_reason: 'tan-required' },
    ]);
    const text: string = root.textContent ?? '';
    expect(text.includes('Sync now')).toBe(syncs);
    expect(text.includes('Enter TAN')).toBe(syncs);
    expect(text.includes('Change PIN')).toBe(owns);
    expect(text.includes('Add bank connection')).toBe(owns);
  });

  it('explains that the demo has no bank connections', async () => {
    meStub().isDemo.set(true);
    await open();
    await answer([]);
    expect(root.textContent).toContain('The demo runs on sample data');
    expect(root.textContent).not.toContain('Add bank connection');
  });

  it('says when the connections could not be loaded', async () => {
    await open();
    httpMock.expectOne('/api/bank-connections').flush('boom', serverError(TRACE_ID_A));
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(TRACE_ID_A);
  });

  describe('a link to a connection', () => {
    it('is followed once the list is there, without starting a sync, and works again', async () => {
      await open(LINK);
      await settle();
      expect(selection.connectionId()).toBeNull();
      await answer();

      expect(selection.connectionId()).toBe(4);
      expect(root.querySelector('app-sync-panel')).not.toBeNull();
      expect(TestBed.inject(Router).url).toBe('/en/bank-connections');
      sync(4, 'GET').flush(syncState({ running: false }));
      httpMock.expectNone((r) => r.method === 'POST');

      button('Back to Bank connections').click();
      await settle();
      button('Testbank').click();
      await settle();
      await harness.navigateByUrl(LINK);
      await settle();
      expect(selection.connectionId()).toBe(4);
      expect(root.querySelector('app-sync-panel')).not.toBeNull();
      expect(TestBed.inject(Router).url).toBe('/en/bank-connections');
    });

    it.each(['99', 'x', '-1'])('is ignored for the unknown connection %s', async (id) => {
      await open(`/en/bank-connections?connection=${id}&panel=sync`);
      await answer();
      // As without a link: the first one is chosen.
      expect(selection.connectionId()).toBe(3);
      expect(root.querySelector('app-sync-panel')).toBeNull();
      expect(TestBed.inject(Router).url).toBe('/en/bank-connections');
    });

    it('asks about unsaved input first', async () => {
      await open();
      await answer();
      button('Testbank').click();
      await settle();
      editor().editSettings({ tan_method: '920' });

      await harness.navigateByUrl(LINK);
      await settle();
      const question: HTMLElement | null = document.querySelector('app-unsaved-dialog');
      expect(question).not.toBeNull();
      expect(selection.connectionId()).toBe(3);

      TestBed.inject(Dialog).closeAll();
      await settle();
      expect(selection.connectionId()).toBe(3);
      expect(root.querySelector('app-sync-panel')).toBeNull();
      expect(TestBed.inject(Router).url).toBe('/en/bank-connections');
    });
  });

  describe('adding a connection', () => {
    function wizard(): SetupWizardComponent {
      return harness.fixture.debugElement.query(By.directive(SetupWizardComponent))
        .componentInstance as SetupWizardComponent;
    }

    async function add(): Promise<void> {
      await open();
      await answer();
      button('Testbank').click();
      await settle();
      button('Add bank connection').click();
      await settle();
      httpMock.expectOne('/api/accounts').flush([]);
      await settle();
    }

    it('takes the place of the list, and gives it back when cancelled', async () => {
      await add();
      expect(cards()).toHaveLength(0);
      expect(selection.connectionId()).toBeNull();
      expect(root.querySelector('app-view-toolbar')?.textContent).not.toContain('Add');
      expect(document.querySelector('.cdk-dialog-container')).toBeNull();

      button('Cancel').click();
      await settle();
      expect(cards()).toHaveLength(2);
      expect(selection.connectionId()).toBe(3);
    });

    it('shows the first sync of the new connection', async () => {
      await add();
      wizard().completed.emit(9);
      const added: BankConnection = bankConnection({ id: 9, bank_name: 'New Bank' });
      httpMock.expectOne('/api/bank-connections').flush([FIRST, SECOND, added]);
      answerFinance();
      await settle();

      expect(root.querySelector('app-setup-wizard')).toBeNull();
      expect(selection.connectionId()).toBe(9);
      expect(root.querySelector('app-sync-panel')?.textContent).toContain('New Bank');
      expect(TestBed.inject(BankConnectionsService).syncStates().has(9)).toBe(true);
      sync(9, 'GET');
    });

    it('ends with the owner role', async () => {
      await add();
      meStub().role.set('editor');
      await settle();
      expect(root.querySelector('app-setup-wizard')).toBeNull();
    });
  });
});
