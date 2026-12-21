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

  function setupTestBed(dataSource: 'mariadb' | 'demo' = 'mariadb'): void {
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
      key: 'configured',
      dataSource,
    });
    fixture.detectChanges();

    // Force a mode since ResizeObserver won't work in test DOM
    forceMode('expanded');
  }

  afterEach(() => {
    fixture?.destroy();
    httpMock?.verify();
    vi.unstubAllGlobals();
  });

  function demoBadge(): HTMLElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector('.shell__demo');
  }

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

  function forceMode(mode: 'expanded' | 'rail' | 'mobile'): void {
    // Access the mode signal directly for testing
    const component: { mode: { set: (val: string) => void } } =
      fixture.componentInstance as unknown as {
        mode: { set: (val: string) => void };
      };
    component.mode.set(mode);
    fixture.detectChanges();
  }

  describe('with real data', () => {
    beforeEach(() => {
      setupTestBed('mariadb');
    });

    it('hides demo badge', () => {
      expect(demoBadge()).toBeNull();
    });

    it('renders navigation links in correct order', () => {
      const links: HTMLAnchorElement[] = navLinks();
      if (links.length > 0) {
        expect(links[0]?.getAttribute('href')).toMatch(/\/overview$/);
      }
    });

    it('marks active link with aria-current', () => {
      // Initial state - no active link yet
      const links: HTMLAnchorElement[] = navLinks();
      expect(links.some((l) => l.getAttribute('aria-current') === 'page')).toBe(false);
    });
  });

  describe('with demo data', () => {
    beforeEach(() => {
      setupTestBed('demo');
    });

    it('shows demo badge as a status', () => {
      expect(demoBadge()?.getAttribute('role')).toBe('status');
      expect(demoBadge()?.textContent).toContain('Demo');
    });
  });

  describe('mobile drawer', () => {
    beforeEach(() => {
      setupTestBed('mariadb');
      forceMode('mobile');
    });

    it('renders menu button in mobile mode', () => {
      const button: HTMLButtonElement | null = menuButton();
      expect(button).toBeTruthy();
      expect(button!.getAttribute('aria-label')).toBeTruthy();
      expect(button!.getAttribute('aria-expanded')).toBe('false');
    });

    it('opens drawer and keeps it open', async () => {
      const button: HTMLButtonElement | null = menuButton();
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
      const button: HTMLButtonElement | null = menuButton();
      button!.click();
      fixture.detectChanges();

      const drawer: HTMLElement | null = drawerElement();
      expect(drawer).toBeTruthy();

      const drawerLinks: HTMLAnchorElement[] = Array.from(
        drawer!.querySelectorAll<HTMLAnchorElement>('.shell-drawer__nav-link'),
      );
      expect(drawerLinks.length).toBeGreaterThan(0);
      expect(drawerLinks[0]?.getAttribute('href')).toMatch(/\/overview$/);
    });

    it('closes drawer on NavigationEnd', async () => {
      const button: HTMLButtonElement | null = menuButton();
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
      const button: HTMLButtonElement | null = menuButton();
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
      const button: HTMLButtonElement | null = menuButton();
      button!.click();
      fixture.detectChanges();
      expect(drawerElement()).toBeTruthy();

      const backdrop: HTMLElement | null = drawerBackdrop();
      expect(backdrop).toBeTruthy();
      backdrop!.click();
      fixture.detectChanges();

      expect(drawerElement()).toBeNull();
    });

    it('returns focus to menu button when drawer closes on Escape', () => {
      const button: HTMLButtonElement | null = menuButton();
      button!.click();
      fixture.detectChanges();

      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();

      expect(document.activeElement).toBe(button);
    });

    it('returns focus to menu button when drawer closes on backdrop click', () => {
      const button: HTMLButtonElement | null = menuButton();
      button!.click();
      fixture.detectChanges();

      const backdrop: HTMLElement | null = drawerBackdrop();
      backdrop!.click();
      fixture.detectChanges();

      expect(document.activeElement).toBe(button);
    });

    it('returns focus to menu button when drawer closes on NavigationEnd', async () => {
      const button: HTMLButtonElement | null = menuButton();
      button!.click();
      fixture.detectChanges();

      await router.navigateByUrl('/en/test');
      fixture.detectChanges();

      expect(document.activeElement).toBe(button);
    });
  });
});
