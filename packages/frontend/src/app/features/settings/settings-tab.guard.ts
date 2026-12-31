import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import type { Me } from '@malva/shared/contracts/user';
import { Observable, map } from 'rxjs';
import { MeService } from '../../core/services/me.service';
import { isTabOpen, type SettingsTab } from './settings-tabs';

/** Sends a user who may not open `tab` to `fallback`, the first settings tab. */
export function settingsTabGuard(tab: SettingsTab, fallback: SettingsTab): CanActivateFn {
  return (_route, state): Observable<boolean | UrlTree> => {
    const router: Router = inject(Router);
    // `/<locale>/settings/<tab>`: the first segment is the locale.
    const locale: string | undefined = state.url.split('/')[1];
    if (!locale) throw new Error(`Settings URL without a locale segment: ${state.url}`);
    return inject(MeService)
      .load()
      .pipe(
        map((me: Me): boolean | UrlTree =>
          isTabOpen(tab, me) ? true : router.createUrlTree([locale, 'settings', fallback.path]),
        ),
      );
  };
}
