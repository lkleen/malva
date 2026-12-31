import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import type { Me, UserError } from '@malva/shared/contracts/user';
import { catchError, throwError } from 'rxjs';
import { LocaleService } from '../services/locale.service';
import { MeService } from '../services/me.service';
import { userErrorOf } from '../utils/user-errors';

/**
 * Follows what a refused request says about the user; the failure still reaches the caller.
 *
 * - `409` `database-not-configured` (for example after the settings were lost): the owner goes to
 *   the setup, everyone else to the access page.
 * - `403` `access-required`: the role is gone. Reload the user, then the access page.
 * - `403` `role-not-sufficient`: the role changed. Reload the user, so the controls follow.
 *
 * The About page is open to everyone, so it is never left. `/api/me` itself is passed through:
 * its failure must not ask for it again.
 */
export const accessInterceptor: HttpInterceptorFn = (request, next) => {
  if (request.url === '/api/me') return next(request);
  const me: MeService = inject(MeService);
  const router: Router = inject(Router);
  const locale: LocaleService = inject(LocaleService);

  function open(page: 'setup' | 'access'): void {
    const url: string = router.currentNavigation()?.extractedUrl.toString() ?? router.url;
    const current: string | undefined = url.split(/[?#]/)[0]?.split('/')[2];
    if (current === 'about' || current === page) return;
    void router.navigateByUrl(`/${locale.locale()}/${page}`);
  }

  function revalidate(then: (refreshed: Me) => void): void {
    // A failure is kept in `me.error`, which the user menu shows.
    me.revalidate().subscribe({ next: then, error: (): void => undefined });
  }

  return next(request).pipe(
    catchError((failure: unknown) => {
      const code: UserError['error'] | null = userErrorOf(failure);
      if (code === 'database-not-configured') {
        if (me.me() !== null) me.markUnconfigured();
        // Before the user is known, the access page's guard sends an owner on to the setup.
        open(me.isOwner() ? 'setup' : 'access');
      } else if (code === 'access-required') {
        revalidate((refreshed: Me): void => {
          if (refreshed.role === null) open('access');
        });
      } else if (code === 'role-not-sufficient') {
        revalidate((): void => undefined);
      }
      return throwError(() => failure);
    }),
  );
};
