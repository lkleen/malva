import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { TestRequest } from '@angular/common/http/testing';
import { NgZone } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type {
  BankConnectionSetupState,
  BankDirectoryEntry,
  TanMethodOption,
} from '@malva/shared/contracts/bank-connections';
import { account } from '../../transactions/testing/transaction-fixture';
import { bankAccountProposal } from '../bank-connections.fixture';
import { SETUP_POLL_MS, SetupWizardComponent } from './setup-wizard.component';

const BANK: BankDirectoryEntry = {
  bank_code: '37040044',
  name: 'Testbank',
  city: 'Musterstadt',
  bic: 'TESTDEFFXXX',
  server_url: 'https://bank.test/fints',
};

function method(overrides: Partial<TanMethodOption> = {}): TanMethodOption {
  return {
    id: '902',
    name: 'photoTAN',
    decoupled: false,
    media: [],
    media_required: false,
    supported: true,
    ...overrides,
  };
}

describe('SetupWizardComponent', () => {
  let httpMock: HttpTestingController;
  let fixture: ComponentFixture<SetupWizardComponent>;
  let result: number | 'open' | 'cancelled';

  beforeEach(async () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
    result = 'open';
    fixture = TestBed.createComponent(SetupWizardComponent);
    fixture.componentInstance.completed.subscribe((id: number) => (result = id));
    fixture.componentInstance.cancelled.subscribe(() => (result = 'cancelled'));
    document.body.append(fixture.nativeElement as HTMLElement);
    await settle();
    httpMock.expectOne('/api/accounts').flush([account({ id: 4, label: 'Giro', iban: 'DE1' })]);
    await settle();
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  async function settle(ms = 0): Promise<void> {
    render();
    await vi.advanceTimersByTimeAsync(ms);
    render();
  }

  /** Renders inside the zone, as the app does. */
  function render(): void {
    TestBed.inject(NgZone).run((): void => TestBed.tick());
  }

  function dialog(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function text(): string {
    return dialog().textContent ?? '';
  }

  function query<T extends Element>(selector: string): T {
    const el: T | null = dialog().querySelector<T>(selector);
    if (!el) throw new Error(`${selector} not rendered`);
    return el;
  }

  function button(label: string): HTMLButtonElement {
    const found: HTMLButtonElement | undefined = Array.from(
      dialog().querySelectorAll<HTMLButtonElement>('button'),
    ).find((el: HTMLButtonElement) => el.textContent?.trim() === label);
    if (!found) throw new Error(`button "${label}" not rendered`);
    return found;
  }

  async function type(selector: string, value: string): Promise<void> {
    const el: HTMLInputElement = query<HTMLInputElement>(selector);
    el.value = value;
    el.dispatchEvent(new Event('input'));
    await settle();
  }

  async function click(el: HTMLElement): Promise<void> {
    el.click();
    await settle();
  }

  function currentStep(): string {
    return query('[aria-current="step"]').textContent?.trim() ?? '';
  }

  async function chooseBank(): Promise<void> {
    await type('#setup-wizard-query', 'Test');
    await settle(300);
    const search: TestRequest = httpMock.expectOne((r) => r.url === '/api/banks');
    expect(search.request.params.get('q')).toBe('Test');
    search.flush([BANK]);
    await settle();
    await click(query<HTMLInputElement>('input[name="setup-wizard-bank"]'));
    await click(button('Continue'));
  }

  async function logIn(): Promise<TestRequest> {
    await chooseBank();
    await type('#setup-wizard-login-name', 'jane');
    await type('#setup-wizard-pin', 'secret');
    await click(button('Log in'));
    return httpMock.expectOne('/api/bank-connections/setup');
  }

  async function reach(state: BankConnectionSetupState): Promise<void> {
    (await logIn()).flush(state);
    await settle();
  }

  it('moves focus to each step heading and marks the current step', async () => {
    expect(currentStep()).toContain('Bank');
    expect(document.activeElement?.textContent?.trim()).toBe('Find your bank');

    await chooseBank();

    expect(currentStep()).toContain('Login');
    expect(document.activeElement?.textContent?.trim()).toBe('Online-banking login');
  });

  it('sends the login with the PIN once and clears the PIN field', async () => {
    const start: TestRequest = await logIn();

    expect(start.request.method).toBe('POST');
    expect(start.request.body).toEqual({
      bank_code: '37040044',
      bank_name: 'Testbank',
      server_url: 'https://bank.test/fints',
      login_name: 'jane',
      customer_id: null,
      pin: 'secret',
    });
    expect(query<HTMLInputElement>('#setup-wizard-pin').value).toBe('');
    start.flush({ step: 'connecting' });
    await settle();
    expect(currentStep()).toContain('TAN');
  });

  it('polls while connecting and shows the offered TAN methods', async () => {
    await reach({ step: 'connecting' });
    expect(text()).toContain('Connecting to your bank');

    await settle(SETUP_POLL_MS - 1);
    httpMock.expectNone('/api/bank-connections/setup');
    await settle(1);
    httpMock.expectOne('/api/bank-connections/setup').flush({
      step: 'tan-method',
      tan_methods: [
        method({ id: '911', name: 'chipTAN flicker', supported: false }),
        method({ id: '902', name: 'photoTAN' }),
      ],
    });
    await settle();

    const radios: HTMLInputElement[] = Array.from(
      dialog().querySelectorAll<HTMLInputElement>('input[name="setup-wizard-method"]'),
    );
    expect(radios.map((r) => r.disabled)).toEqual([true, false]);
    expect(radios[1].checked).toBe(true);
    expect(text()).toContain('chipTAN flicker (not supported by Malva)');

    await click(button('Continue'));
    const choice: TestRequest = httpMock.expectOne('/api/bank-connections/setup/tan-method');
    expect(choice.request.body).toEqual({ tan_method: '902', tan_medium: null });
    choice.flush({ step: 'tan', challenge: { kind: 'tan', message: 'SMS sent', image: null } });
  });

  it('shows the photoTAN image and sends the typed TAN', async () => {
    await reach({
      step: 'tan',
      challenge: { kind: 'phototan', message: null, image: 'data:image/png;base64,AAAA' },
    });

    expect(query<HTMLImageElement>('img').getAttribute('src')).toBe('data:image/png;base64,AAAA');
    await type('app-tan-challenge input', '123456');
    await click(button('Confirm'));

    const answer: TestRequest = httpMock.expectOne('/api/bank-connections/setup/tan');
    expect(answer.request.body).toEqual({ tan: '123456' });
    expect(query<HTMLInputElement>('app-tan-challenge input').value).toBe('');
    answer.flush({ step: 'accounts', accounts: [bankAccountProposal()] });
    await settle();
    expect(currentStep()).toContain('Accounts');
  });

  it('keeps polling for a decoupled approval and confirms it on request', async () => {
    const decoupled: BankConnectionSetupState = {
      step: 'tan',
      challenge: { kind: 'decoupled', message: null, image: null },
    };
    await reach(decoupled);
    expect(text()).toContain('Waiting for approval in your banking app');

    await settle(SETUP_POLL_MS);
    httpMock.expectOne('/api/bank-connections/setup').flush(decoupled);
    await settle(SETUP_POLL_MS);
    const pendingPoll: TestRequest = httpMock.expectOne('/api/bank-connections/setup');

    await click(button('I approved it'));
    expect(pendingPoll.cancelled).toBe(true);
    const answer: TestRequest = httpMock.expectOne('/api/bank-connections/setup/tan');
    expect(answer.request.body).toEqual({});
    answer.flush({ step: 'accounts', accounts: [bankAccountProposal()] });
    await settle();
    expect(currentStep()).toContain('Accounts');
  });

  it('goes back to the login with a message when the bank rejects the PIN', async () => {
    await reach({ step: 'connecting' });
    await settle(SETUP_POLL_MS);
    httpMock
      .expectOne('/api/bank-connections/setup')
      .flush({ step: 'failed', error: 'pin-rejected', trace_id: 'a'.repeat(32) });
    await settle();

    expect(currentStep()).toContain('Login');
    expect(query('[role="alert"]').textContent).toContain('The bank rejected the PIN');
    expect(query('[role="alert"]').textContent).toContain('a'.repeat(32));
    expect(query<HTMLInputElement>('#setup-wizard-login-name').value).toBe('jane');
  });

  it('explains an unsupported TAN method', async () => {
    await reach({ step: 'failed', error: 'unsupported-tan-method', trace_id: null });

    expect(currentStep()).toContain('Login');
    expect(query('[role="alert"]').textContent).toContain('Malva cannot use this TAN method');
  });

  it('stays on the login when another setup is busy', async () => {
    (await logIn()).flush({ error: 'busy' }, { status: 409, statusText: 'Conflict' });
    await settle();

    expect(currentStep()).toContain('Login');
    expect(query('[role="alert"]').textContent).toContain('already running');
  });

  it('links the accounts, chooses the sync and completes the setup', async () => {
    await reach({
      step: 'accounts',
      accounts: [
        bankAccountProposal({ key: '100/', account_id: 4 }),
        bankAccountProposal({
          key: '200/',
          name: 'Visa',
          iban: null,
          account_number: '200',
          suggested_type: 'credit_card',
        }),
        bankAccountProposal({ key: '300/', name: 'Depot', syncable: false }),
      ],
    });
    expect(text()).toContain('Can’t be synced yet');
    expect(text()).toContain('suggested type: Credit card');

    await click(button('Continue'));
    expect(currentStep()).toContain('Sync');
    const storePin: HTMLInputElement = query<HTMLInputElement>('input[type="checkbox"]');
    expect(storePin.checked).toBe(true);
    expect(storePin.disabled).toBe(true);
    expect(text()).toContain('Girokonto → Giro');
    expect(text()).toContain('Visa → new account');

    const off: HTMLInputElement = dialog().querySelectorAll<HTMLInputElement>(
      'input[name="setup-wizard-interval"]',
    )[0];
    await click(off);
    expect(storePin.disabled).toBe(false);
    await click(storePin);

    await click(button('Connect and sync'));
    const complete: TestRequest = httpMock.expectOne('/api/bank-connections/setup/complete');
    expect(complete.request.body).toEqual({
      links: [
        { key: '100/', target: { kind: 'existing', account_id: 4 } },
        { key: '200/', target: { kind: 'new', label: null, type: 'credit_card' } },
      ],
      sync_interval: 'off',
      store_pin: false,
      first_sync: 'all',
    });
    complete.flush({ connection_id: 9 }, { status: 201, statusText: 'Created' });
    await settle();
    expect(result).toBe(9);
    httpMock.expectNone('/api/bank-connections/setup');
  });

  it('asks to be closed when cancelled, at any step', async () => {
    await click(button('Cancel'));
    expect(result).toBe('cancelled');
    await chooseBank();
    result = 'open';
    await click(button('Cancel'));
    expect(result).toBe('cancelled');
  });

  it('cancels the setup session when removed before the end', async () => {
    await reach({ step: 'connecting' });

    fixture.destroy();

    const cancel: TestRequest = httpMock.expectOne(
      (r) => r.method === 'DELETE' && r.url === '/api/bank-connections/setup',
    );
    cancel.flush(null, { status: 204, statusText: 'No Content' });
    await settle(SETUP_POLL_MS);
    httpMock.expectNone('/api/bank-connections/setup');
  });
});
