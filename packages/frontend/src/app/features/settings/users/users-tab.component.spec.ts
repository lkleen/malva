import { registerLocaleData } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import localeDe from '@angular/common/locales/de';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AppUser, UserError } from '@malva/shared/contracts/user';
import { of, throwError } from 'rxjs';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import {
  TRACE_ID_A,
  failedRequest,
  traceparentOf,
} from '../../../core/utils/testing/traced-response';
import { UsersTabComponent } from './users-tab.component';

registerLocaleData(localeDe);

const AT: string = '2026-12-30T10:00:00.000Z';
const ANNA: AppUser = { username: 'anna', role: 'owner', requestedAt: null };
const BEN: AppUser = { username: 'ben', role: 'editor', requestedAt: AT };
const CARL: AppUser = { username: 'carl', role: null, requestedAt: AT };

describe('UsersTabComponent', () => {
  const refresh = vi.fn();
  let fixture: ComponentFixture<UsersTabComponent>;
  let http: HttpTestingController;
  let el: HTMLElement;

  beforeEach(async () => {
    refresh.mockReset().mockReturnValue(of(null));
    TestBed.configureTestingModule({
      imports: [UsersTabComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: MeService, useValue: { user: signal('anna'), refresh } },
      ],
    });
    TestBed.inject(LocaleService).locale.set('en');
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(UsersTabComponent);
    el = fixture.nativeElement;
    await settle();
  });

  afterEach(() => {
    fixture.destroy();
  });

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function answerList(users: readonly AppUser[] = [ANNA, BEN, CARL]): Promise<void> {
    http.expectOne('/api/users').flush(users);
    await settle();
  }

  function row(username: string): HTMLTableRowElement {
    const found: HTMLTableRowElement | undefined = Array.from(
      el.querySelectorAll<HTMLTableRowElement>('tbody tr'),
    ).find((tr) => tr.querySelector('.users-tab__name')?.textContent === username);
    if (!found) throw new Error(`No row for ${username}`);
    return found;
  }

  function control<T extends HTMLElement>(username: string, name: string): T {
    const found: T | null = row(username).querySelector<T>(`.users-tab__${name}`);
    if (!found) throw new Error(`No ${name} for ${username}`);
    return found;
  }

  async function click(username: string, name: string): Promise<void> {
    control(username, name).click();
    await settle();
  }

  async function pick(username: string, role: string): Promise<void> {
    const picker: HTMLSelectElement = control<HTMLSelectElement>(username, 'picker');
    picker.value = role;
    picker.dispatchEvent(new Event('change'));
    await settle();
  }

  function dialog(): HTMLElement | null {
    return document.querySelector<HTMLElement>('app-users-confirm-dialog');
  }

  async function answerDialog(confirm: boolean): Promise<void> {
    const buttons = dialog()?.querySelectorAll<HTMLButtonElement>('.app-dialog__button');
    if (!buttons) throw new Error('No dialog is open');
    buttons[confirm ? 1 : 0]?.click();
    await settle();
  }

  function alerts(): string {
    return Array.from(el.querySelectorAll('[role="alert"]'), (a) => a.textContent).join(' ');
  }

  it('shows loading, then requests and users apart, the own row marked', async () => {
    expect(el.textContent).toContain('Loading users');
    await answerList();
    const requests = el.querySelector('.users-tab__section--requests');
    expect(requests?.textContent).toContain('carl');
    expect(requests?.textContent).toContain('2026');
    expect(requests?.textContent).not.toContain('ben');
    expect(control<HTMLSelectElement>('carl', 'picker').value).toBe('viewer');
    expect(control<HTMLSelectElement>('ben', 'picker').value).toBe('editor');
    expect(control('ben', 'picker').getAttribute('aria-label')).toBe('Role for ben');
    expect(row('anna').querySelector('.users-tab__you')).not.toBeNull();
    expect(row('ben').querySelector('.users-tab__you')).toBeNull();
  });

  it('says briefly that there are no open requests', async () => {
    await answerList([ANNA]);
    expect(el.querySelector('.users-tab__section--requests')?.textContent).toContain(
      'No open requests.',
    );
  });

  it('formats the request date in the active locale', async () => {
    await answerList();
    TestBed.inject(LocaleService).locale.set('de');
    await settle();
    expect(row('carl').textContent).toContain('30.12.2026');
  });

  it('grants the picked role once and reloads', async () => {
    await answerList();
    await pick('carl', 'editor');
    await click('carl', 'grant');
    await click('carl', 'grant');
    await click('carl', 'decline');
    const put = http.expectOne('/api/users/carl');
    expect(put.request.body).toEqual({ role: 'editor' });
    put.flush(null);
    await settle();
    expect(control('carl', 'grant').getAttribute('aria-disabled')).toBe('true');
    await answerList([ANNA, BEN, { ...CARL, role: 'editor' }]);
    expect(control('carl', 'remove').getAttribute('aria-disabled')).toBeNull();
  });

  it('declines a request without asking', async () => {
    await answerList();
    await click('carl', 'decline');
    expect(http.expectOne('/api/users/carl').request.method).toBe('DELETE');
  });

  it('confirms removal, and sends nothing when cancelled', async () => {
    await answerList();
    await click('ben', 'remove');
    expect(dialog()?.textContent).toContain('Remove ben?');
    await answerDialog(false);
    http.expectNone('/api/users/ben');
    expect(control('ben', 'remove').getAttribute('aria-disabled')).toBeNull();

    await click('ben', 'remove');
    await answerDialog(true);
    expect(http.expectOne('/api/users/ben').request.method).toBe('DELETE');
  });

  it('confirms granting owner, to a request and to a user', async () => {
    await answerList();
    await pick('carl', 'owner');
    await click('carl', 'grant');
    http.expectNone('/api/users/carl');
    await answerDialog(true);
    expect(http.expectOne('/api/users/carl').request.body).toEqual({ role: 'owner' });

    await pick('ben', 'owner');
    await click('ben', 'change');
    expect(dialog()?.textContent).toContain('Make ben an owner?');
    await answerDialog(false);
    expect(control<HTMLSelectElement>('ben', 'picker').value).toBe('editor');
  });

  it('changes a role below owner without asking', async () => {
    await answerList();
    await pick('ben', 'viewer');
    await click('ben', 'change');
    expect(dialog()).toBeNull();
    expect(http.expectOne('/api/users/ben').request.body).toEqual({ role: 'viewer' });
  });

  it('confirms giving up the own owner role, then reloads the own role instead of the list', async () => {
    await answerList();
    await pick('anna', 'viewer');
    await click('anna', 'change');
    expect(dialog()?.textContent).toContain('Give up your owner role?');
    await answerDialog(true);
    http.expectOne('/api/users/anna').flush(null);
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    http.expectNone('/api/users');
  });

  it('says when the own role changed but could not be read again', async () => {
    refresh.mockReturnValue(throwError(() => failedRequest(TRACE_ID_A)));
    await answerList();
    await click('anna', 'remove');
    expect(dialog()?.textContent).toContain('Another owner has to grant it again');
    await answerDialog(true);
    http.expectOne('/api/users/anna').flush(null);
    await settle();
    expect(alerts()).toContain('could not be updated');
    expect(alerts()).toContain(TRACE_ID_A);
  });

  it('never lets an older list replace a newer one', async () => {
    await answerList();
    await click('carl', 'decline');
    http.expectOne('/api/users/carl').flush(null);
    const older = http.expectOne('/api/users');
    await click('ben', 'remove');
    await answerDialog(true);
    http.expectOne('/api/users/ben').flush(null);
    expect(older.cancelled).toBe(true);
    await answerList([ANNA]);
    expect(el.textContent).not.toContain('carl');
    expect(el.textContent).not.toContain('ben');
  });

  const changeErrors: readonly [UserError['error'], number, string, boolean][] = [
    ['last-owner', 409, 'Make someone else an owner first', true],
    ['unknown-user', 404, 'no user or request named ben', true],
    ['role-not-sufficient', 403, 'no longer allows managing users', false],
    ['access-required', 403, 'no longer have access', false],
    ['demo-mode', 409, 'demo runs on sample data', true],
    ['local-mode', 409, 'local database', true],
  ];

  for (const [code, status, text, reloads] of changeErrors) {
    it(`explains ${code}, shows the stored role again`, async () => {
      await answerList();
      await pick('ben', 'viewer');
      await click('ben', 'change');
      http
        .expectOne('/api/users/ben')
        .flush(
          { error: code },
          { status, statusText: 'Error', headers: traceparentOf(TRACE_ID_A) },
        );
      await settle();
      expect(alerts()).toContain(text);
      expect(alerts()).toContain(TRACE_ID_A);
      expect(control<HTMLSelectElement>('ben', 'picker').value).toBe('editor');
      if (reloads) await answerList();
      else http.expectNone('/api/users');
      expect(control('ben', 'remove').getAttribute('aria-disabled')).toBeNull();
      expect(alerts()).toContain(text);
    });
  }

  it('tells a server that did not answer from one that failed', async () => {
    await answerList();
    await click('carl', 'decline');
    http.expectOne('/api/users/carl').error(new ProgressEvent('error'));
    await settle();
    expect(alerts()).toContain('did not answer the change for carl');
    expect(el.querySelector('.trace-id')).toBeNull();
    await answerList();

    await click('carl', 'decline');
    http.expectOne('/api/users/carl').flush('boom', { status: 500, statusText: 'Error' });
    await settle();
    expect(alerts()).toContain('could not save the change for carl');
  });

  it('explains a failed list and loads again on request', async () => {
    http
      .expectOne('/api/users')
      .flush('boom', { status: 500, statusText: 'Error', headers: traceparentOf(TRACE_ID_A) });
    await settle();
    expect(alerts()).toContain('could not list the users');
    expect(alerts()).toContain(TRACE_ID_A);
    expect(el.textContent).not.toContain('Loading users');

    el.querySelector<HTMLButtonElement>('.users-tab__load-error button')?.click();
    http.expectOne('/api/users').error(new ProgressEvent('error'));
    await settle();
    expect(alerts()).toContain('users were not loaded');

    el.querySelector<HTMLButtonElement>('.users-tab__load-error button')?.click();
    await answerList();
    expect(alerts()).toBe('');
  });
});
