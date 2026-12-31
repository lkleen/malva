import { TestBed } from '@angular/core/testing';
import { Route, Router, UrlSegment, UrlTree, type CanMatchFn } from '@angular/router';
import type { Me, Role } from '@malva/shared/contracts/user';
import { Observable, of } from 'rxjs';
import { MeService } from '../services/me.service';
import { accessGuard, appGuard, setupGuard } from './access.guard';

type Page = 'app' | 'setup' | 'access';

const GUARDS: Record<Page, CanMatchFn> = {
  app: appGuard,
  setup: setupGuard,
  access: accessGuard,
};

/** The page each redirect target belongs to. */
const PAGE_OF: Record<string, Page> = {
  'de/overview': 'app',
  'de/accounts': 'app',
  'de/setup': 'setup',
  'de/access': 'access',
};

interface Case {
  readonly role: Role | null;
  readonly database: Me['database'];
  /** What each guard answers: `true`, or where it sends the user. */
  readonly app: true | string;
  readonly setup: true | string;
  readonly access: true | string;
}

const NOWHERE: Pick<Case, 'app' | 'setup' | 'access'> = {
  app: 'de/access',
  setup: 'de/access',
  access: true,
};

const CASES: readonly Case[] = [
  { role: null, database: 'configured', ...NOWHERE },
  { role: null, database: 'unconfigured', ...NOWHERE },
  { role: 'viewer', database: 'unconfigured', ...NOWHERE },
  { role: 'editor', database: 'unconfigured', ...NOWHERE },
  { role: 'owner', database: 'unconfigured', app: 'de/setup', setup: true, access: 'de/setup' },
  {
    role: 'viewer',
    database: 'configured',
    app: true,
    setup: 'de/accounts',
    access: 'de/overview',
  },
  {
    role: 'editor',
    database: 'configured',
    app: true,
    setup: 'de/accounts',
    access: 'de/overview',
  },
  { role: 'owner', database: 'configured', app: true, setup: 'de/accounts', access: 'de/overview' },
];

function answer(page: Page, state: Case): boolean | string {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: MeService,
        useValue: {
          load: () => of({ user: 'lars', role: state.role, database: state.database }),
        },
      },
      { provide: Router, useValue: { createUrlTree: (commands: string[]) => commands.join('/') } },
    ],
  });
  const segments: UrlSegment[] = [new UrlSegment('de', {})];
  let value: boolean | UrlTree | undefined;
  TestBed.runInInjectionContext(
    () => GUARDS[page]({} as Route, segments) as Observable<boolean | UrlTree>,
  ).subscribe((result: boolean | UrlTree) => (value = result));
  if (value === undefined) throw new Error('the guard did not answer');
  return value as boolean | string;
}

describe('access guards', () => {
  describe.each(CASES)('role $role, database $database', (state: Case) => {
    it.each(['app', 'setup', 'access'] as const)('%s', (page: Page) => {
      expect(answer(page, state)).toBe(state[page]);
    });

    it('never redirects twice', () => {
      for (const page of ['app', 'setup', 'access'] as const) {
        const first: boolean | string = answer(page, state);
        if (typeof first === 'string') expect(answer(PAGE_OF[first], state)).toBe(true);
      }
    });
  });
});
