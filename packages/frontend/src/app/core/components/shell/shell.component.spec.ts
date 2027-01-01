import { Component } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { installLocalStorageMock } from '../../utils/testing/local-storage-mock';
import { installMutationObserverMock } from '../../utils/testing/mutation-observer-mock';
import { ShellComponent } from './shell.component';

@Component({ template: '' })
class StubComponent {}

describe('ShellComponent', () => {
  let fixture: ComponentFixture<ShellComponent>;
  let httpMock: HttpTestingController;
  let router: Router;

  function setupTestBed(role: 'owner' | null = 'owner'): void {
    installLocalStorageMock();
    installMutationObserverMock();

    TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [
        provideRouter([{ path: 'en/test', component: StubComponent }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();

    // ShellComponent constructor calls me.load(), so handle the HTTP request
    httpMock.expectOne('/api/me').flush({
      user: 'test',
      database: 'configured',
      role,
      dataSource: 'postgres',
    });
    fixture.detectChanges();

    // Force a mode since ResizeObserver won't work in test DOM
    forceMode('rail');
  }

  afterEach(() => {
    fixture?.destroy();
    httpMock?.verify();
    vi.unstubAllGlobals();
  });

  function navLinks(): HTMLAnchorElement[] {
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>(
        '.shell__nav-link',
      ),
    );
  }

  function menuButton(): HTMLButtonElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '.shell__menu-button',
    );
  }

  function drawerElement(): HTMLElement | null {
    return document.querySelector('.shell-drawer');
  }

  function drawerBackdrop(): HTMLElement | null {
    return document.querySelector('.shell-drawer-backdrop');
  }

  function forceMode(mode: 'rail' | 'mobile'): void {
    // Access the mode signal directly for testing
    const component = fixture.componentInstance as unknown as {
      mode: { set: (val: string) => void };
    };
    component.mode.set(mode);
    fixture.detectChanges();
  }

  describe('rail', () => {
    beforeEach(() => {
      setupTestBed();
    });

    it('renders labelled navigation links, the settings last', () => {
      const links: HTMLAnchorElement[] = navLinks();
      expect(links.map((link: HTMLAnchorElement) => link.textContent?.trim())).toEqual([
        'Overview',
        'Banks',
        'Accounts',
        'Transactions',
        'Categories',
        'Settings',
      ]);
      expect(links[0].getAttribute('href')).toMatch(/\/overview$/);
    });

    it('marks the banks while one of them needs the user', () => {
      const banks = (): HTMLAnchorElement => navLinks()[1];
      expect(banks().getAttribute('href')).toMatch(/\/bank-connections$/);
      expect(banks().querySelector('.shell__nav-dot')).toBeNull();

      fixture.componentRef.setInput('banksNeedUser', true);
      fixture.detectChanges();
      expect(banks().querySelector('.shell__nav-dot')).not.toBeNull();
      expect(banks().textContent).toContain('PIN or TAN needed');
      expect(navLinks()[2].textContent).not.toContain('needed');
    });

    it('marks active link with aria-current', () => {
      // Initial state - no active link yet
      const links = navLinks();
      expect(links.some((l) => l.getAttribute('aria-current') === 'page')).toBe(false);
    });
  });

  describe('without a role', () => {
    beforeEach(() => {
      setupTestBed(null);
    });

    it('offers no navigation, in the rail or on a phone', () => {
      expect(navLinks()).toEqual([]);
      forceMode('mobile');
      expect(menuButton()).toBeNull();
    });
  });

  describe('mobile drawer', () => {
    beforeEach(() => {
      setupTestBed();
      forceMode('mobile');
    });

    it('renders menu button in mobile mode', () => {
      const button = menuButton();
      expect(button).toBeTruthy();
      expect(button!.getAttribute('aria-label')).toBeTruthy();
      expect(button!.getAttribute('aria-expanded')).toBe('false');
    });

    it('opens drawer and keeps it open', async () => {
      const button = menuButton();
      expect(drawerElement()).toBeNull();

      button!.click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(drawerElement()).toBeTruthy();
      expect(button!.getAttribute('aria-expanded')).toBe('true');

      // Drawer stays open
      await fixture.whenStable();
      expect(drawerElement()).toBeTruthy();
    });

    it('renders navigation links in drawer', () => {
      const button = menuButton();
      button!.click();
      fixture.detectChanges();

      const drawer = drawerElement();
      expect(drawer).toBeTruthy();

      const drawerLinks = Array.from(
        drawer!.querySelectorAll<HTMLAnchorElement>('.shell-drawer__nav-link'),
      );
      expect(drawerLinks.length).toBeGreaterThan(0);
      expect(drawerLinks[0]?.getAttribute('href')).toMatch(/\/overview$/);
    });

    it('marks the banks in the open drawer, too', () => {
      menuButton()!.click();
      fixture.detectChanges();
      expect(drawerElement()?.querySelector('.shell-drawer__dot')).toBeNull();

      fixture.componentRef.setInput('banksNeedUser', true);
      TestBed.tick();
      const banks = drawerElement()?.querySelector('a[href$="/bank-connections"]');
      expect(banks?.querySelector('.shell-drawer__dot')).not.toBeNull();
      expect(banks?.textContent).toContain('PIN or TAN needed');
    });

    it('closes drawer on NavigationEnd', async () => {
      const button = menuButton();
      button!.click();
      fixture.detectChanges();
      expect(drawerElement()).toBeTruthy();

      // Trigger NavigationEnd via real router navigation
      await router.navigateByUrl('/en/test');
      fixture.detectChanges();

      expect(drawerElement()).toBeNull();
      expect(button!.getAttribute('aria-expanded')).toBe('false');
    });

    it('closes drawer on Escape key', () => {
      const button = menuButton();
      button!.click();
      fixture.detectChanges();
      expect(drawerElement()).toBeTruthy();

      // Dispatch Escape on document.body where CDK's OverlayKeyboardDispatcher listens
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();

      expect(drawerElement()).toBeNull();
      expect(button!.getAttribute('aria-expanded')).toBe('false');
    });

    it('closes drawer on backdrop click', () => {
      const button = menuButton();
      button!.click();
      fixture.detectChanges();
      expect(drawerElement()).toBeTruthy();

      const backdrop = drawerBackdrop();
      expect(backdrop).toBeTruthy();
      backdrop!.click();
      fixture.detectChanges();

      expect(drawerElement()).toBeNull();
    });

    it('returns focus to menu button when drawer closes on Escape', () => {
      const button = menuButton();
      button!.click();
      fixture.detectChanges();

      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();

      expect(document.activeElement).toBe(button);
    });

    it('returns focus to menu button when drawer closes on backdrop click', () => {
      const button = menuButton();
      button!.click();
      fixture.detectChanges();

      const backdrop = drawerBackdrop();
      backdrop!.click();
      fixture.detectChanges();

      expect(document.activeElement).toBe(button);
    });

    it('returns focus to menu button when drawer closes on NavigationEnd', async () => {
      const button = menuButton();
      button!.click();
      fixture.detectChanges();

      await router.navigateByUrl('/en/test');
      fixture.detectChanges();

      expect(document.activeElement).toBe(button);
    });
  });
});
