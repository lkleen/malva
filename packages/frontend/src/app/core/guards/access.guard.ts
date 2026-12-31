import { inject } from '@angular/core';
import { CanMatchFn, Router, UrlSegment, UrlTree } from '@angular/router';
import type { Me } from '@malva/shared/contracts/user';
import { Observable, map } from 'rxjs';
import { MeService } from '../services/me.service';
import { landingOf, type Landing } from '../utils/access';

/** The first segment is the locale; `supportedLocaleGuard` runs before and vouches for it. */
function localeOf(segments: UrlSegment[]): string {
  const locale: string | undefined = segments[0]?.path;
  if (locale === undefined) throw new Error('Route matched without a locale segment');
  return locale;
}

/** Matches for a user who belongs on `page`; `elsewhere` names where the others are sent. */
function guard(page: Landing, elsewhere: Record<Landing, string>): CanMatchFn {
  return (_route, segments: UrlSegment[]): Observable<boolean | UrlTree> => {
    const router: Router = inject(Router);
    return inject(MeService)
      .load()
      .pipe(
        map((me: Me): boolean | UrlTree => {
          const landing: Landing = landingOf(me);
          return landing === page || router.createUrlTree([localeOf(segments), elsewhere[landing]]);
        }),
      );
  };
}

/** The app pages: a role and a configured database. */
export const appGuard: CanMatchFn = guard('app', {
  app: 'overview',
  setup: 'setup',
  access: 'access',
});

/** The first-run setup: an owner while there is no database. */
export const setupGuard: CanMatchFn = guard('setup', {
  app: 'accounts',
  setup: 'setup',
  access: 'access',
});

/** The access page: everyone who can use neither the app nor the setup. */
export const accessGuard: CanMatchFn = guard('access', {
  app: 'overview',
  setup: 'setup',
  access: 'access',
});
