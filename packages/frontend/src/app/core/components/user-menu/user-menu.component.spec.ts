import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LocaleService } from '../../services/locale.service';
import { ThemeService } from '../../services/theme.service';
import { installLocalStorageMock } from '../../utils/testing/local-storage-mock';
import { installMutationObserverMock } from '../../utils/testing/mutation-observer-mock';
import { UserMenuComponent } from './user-menu.component';
import { TRACE_ID_A, serverError } from '../../utils/testing/traced-response';

describe('UserMenuComponent', () => {
  let fixture: ComponentFixture<UserMenuComponent>;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    installLocalStorageMock();
    installMutationObserverMock();
    document.documentElement.className = 'theme-default';

    TestBed.configureTestingModule({
      imports: [UserMenuComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    fixture = TestBed.createComponent(UserMenuComponent);
    httpMock = TestBed.inject(HttpTestingController);

    fixture.detectChanges();
    httpMock.expectOne('/api/me').flush({
      user: 'lars@kleen.email',
      database: 'configured',
      key: 'configured',
      dataSource: 'mariadb',
    });
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
    vi.unstubAllGlobals();
    document.documentElement.className = '';
  });

  function openPanel(): void {
    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.user-menu__trigger')
      ?.click();
    fixture.detectChanges();
  }

  function themeOptions(): HTMLButtonElement[] {
    return Array.from(document.querySelectorAll<HTMLButtonElement>('.user-menu__theme-option'));
  }

  it('offers a radio option for every supported identity', () => {
    openPanel();

    const options = themeOptions();
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      'Malva',
      'Classic',
      'Greenbar',
      'Vault',
      'Private Ledger',
      'Telex',
    ]);
    expect(options.every((o) => o.getAttribute('role') === 'menuitemradio')).toBe(true);
    expect(options.map((o) => o.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
      'false',
      'false',
      'false',
    ]);
  });

  it('choosing a theme option switches the identity and closes the menu', () => {
    const themeService = TestBed.inject(ThemeService);
    openPanel();

    themeOptions()
      .find((o) => o.textContent?.trim() === 'Vault')
      ?.click();
    fixture.detectChanges();

    expect(themeService.currentTheme()).toBe('vault');
    expect(themeOptions().length).toBe(0);

    openPanel();
    expect(
      themeOptions()
        .find((o) => o.getAttribute('aria-checked') === 'true')
        ?.textContent?.trim(),
    ).toBe('Vault');
  });

  describe('language', () => {
    function languageOptions(): HTMLButtonElement[] {
      return Array.from(
        document.querySelectorAll<HTMLButtonElement>('.user-menu__language-option'),
      );
    }

    it('lists every supported locale by its own name, with the active one checked', () => {
      openPanel();

      const options = languageOptions();
      expect(options.map((o) => o.textContent?.trim())).toEqual(['English', 'Deutsch']);
      expect(options.map((o) => o.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    });

    it('choosing a language asks LocaleService to switch and closes the menu', () => {
      const setLocale = vi.spyOn(TestBed.inject(LocaleService), 'setLocale').mockReturnValue();
      openPanel();

      languageOptions()
        .find((o) => o.textContent?.trim() === 'Deutsch')
        ?.click();
      fixture.detectChanges();

      expect(setLocale).toHaveBeenCalledWith('de');
      expect(languageOptions().length).toBe(0);
    });

    it('re-renders its labels in the active locale', () => {
      TestBed.inject(LocaleService).locale.set('de');
      fixture.detectChanges();

      openPanel();

      expect(document.querySelector('.user-menu__panel')?.textContent).toContain('Sprache');
      expect(document.querySelector('.user-menu__identity')?.textContent).toContain(
        'Angemeldet als lars@kleen.email',
      );
    });
  });

  it('includes a settings link that navigates to the settings page', () => {
    openPanel();

    const settingsLink = document.querySelector<HTMLAnchorElement>('.user-menu__settings-link');
    expect(settingsLink).toBeTruthy();
    expect(settingsLink?.getAttribute('href')).toMatch(/\/settings$/);
  });

  it('includes a link to the About page below the settings link', () => {
    openPanel();

    const aboutLink: HTMLAnchorElement | null = document.querySelector<HTMLAnchorElement>(
      '.user-menu__settings-link + .user-menu__about-link',
    );
    expect(aboutLink?.textContent?.trim()).toBe('About Malva');
    expect(aboutLink?.getAttribute('href')).toMatch(/\/about$/);
  });
});

describe('UserMenuComponent identity error', () => {
  beforeEach(() => {
    installLocalStorageMock();
    installMutationObserverMock();
    TestBed.configureTestingModule({
      imports: [UserMenuComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.className = '';
  });

  it.each([TRACE_ID_A, undefined])(
    'shows the trace id of a failed load exactly when answered (%s)',
    (traceId: string | undefined) => {
      const fixture: ComponentFixture<UserMenuComponent> =
        TestBed.createComponent(UserMenuComponent);
      fixture.detectChanges();
      TestBed.inject(HttpTestingController)
        .expectOne('/api/me')
        .flush('boom', serverError(traceId));
      fixture.detectChanges();
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('.user-menu__trigger')
        ?.click();
      fixture.detectChanges();

      expect(document.querySelector('.user-menu__identity--error')).not.toBeNull();
      expect(document.querySelector('.trace-id__value')?.textContent ?? undefined).toBe(traceId);
      fixture.destroy();
    },
  );
});
