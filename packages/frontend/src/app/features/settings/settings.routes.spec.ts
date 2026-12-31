import { ChangeDetectionStrategy, Component, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Route, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { DataSource, Me, Role } from '@malva/shared/contracts/user';
import { of } from 'rxjs';
import { MeService } from '../../core/services/me.service';
import { SETTINGS_ROUTES } from './settings.routes';

@Component({ template: '', changeDetection: ChangeDetectionStrategy.OnPush })
class StubTabComponent {}

/** The real routes and guards, with every tab replaced by an empty component. */
function stubbedRoutes(): Route[] {
  return SETTINGS_ROUTES.map((shell: Route): Route => ({
    ...shell,
    children: (shell.children ?? []).map((child: Route): Route =>
      child.loadComponent
        ? { ...child, loadComponent: undefined, component: StubTabComponent }
        : child,
    ),
  }));
}

function meWith(role: Role, dataSource: DataSource = 'postgres'): Me {
  return { user: 'anna', role, accessRequested: false, database: 'configured', dataSource };
}

describe('settings tabs by role and data source', () => {
  const me: WritableSignal<Me> = signal(meWith('owner'));
  const open: string[] = ['date-presets', 'layouts'];
  const ownerTabs: string[] = [...open, 'database', 'import'];

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: ':locale/settings', children: stubbedRoutes() }]),
        { provide: MeService, useValue: { me, load: () => of(me()) } },
      ],
    });
  });

  function tabPaths(harness: RouterTestingHarness): string[] {
    const links: HTMLAnchorElement[] = Array.from(
      harness.routeNativeElement?.querySelectorAll('a.tab-nav__tab') ?? [],
    );
    return links.map((link: HTMLAnchorElement): string => link.pathname.split('/').at(-1) ?? '');
  }

  async function visit(path: string): Promise<RouterTestingHarness> {
    const harness: RouterTestingHarness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/en/settings/${path}`);
    harness.detectChanges();
    return harness;
  }

  it('shows an owner every tab', async () => {
    me.set(meWith('owner'));
    const harness = await visit('users');
    expect(tabPaths(harness)).toEqual([...ownerTabs, 'users']);
    expect(TestBed.inject(Router).url).toBe('/en/settings/users');
  });

  for (const role of ['editor', 'viewer'] as const) {
    for (const path of ['database', 'import', 'users']) {
      it(`sends a ${role} from ${path} to the first tab`, async () => {
        me.set(meWith(role));
        const harness = await visit(path);
        expect(TestBed.inject(Router).url).toBe('/en/settings/date-presets');
        expect(tabPaths(harness)).toEqual(open);
      });
    }
  }

  for (const dataSource of ['local', 'demo'] as const) {
    it(`has no Users tab with ${dataSource} data, but keeps the owner's other tabs`, async () => {
      me.set(meWith('owner', dataSource));
      const harness = await visit('users');
      expect(TestBed.inject(Router).url).toBe('/en/settings/date-presets');
      expect(tabPaths(harness)).toEqual(ownerTabs);
      await harness.navigateByUrl('/en/settings/database');
      expect(TestBed.inject(Router).url).toBe('/en/settings/database');
    });
  }

  it('follows a role change: the tabs go and an open closed tab is left', async () => {
    me.set(meWith('owner'));
    const harness = await visit('users');
    me.set(meWith('viewer'));
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/en/settings/date-presets');
    expect(tabPaths(harness)).toEqual(open);
  });
});
