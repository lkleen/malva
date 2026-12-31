import { InjectionToken, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import type { Me } from '@malva/shared/contracts/user';
import { Observable, filter, of, take } from 'rxjs';
import { landingOf } from '../utils/access';
import { MeService } from './me.service';

/**
 * Emits once the user's own settings may be asked for. The services that load them on construction
 * wait for it. Open by default; the app provides {@link userDataReady}.
 */
export const USER_DATA_GATE = new InjectionToken<Observable<unknown>>('USER_DATA_GATE', {
  providedIn: 'root',
  factory: (): Observable<unknown> => of(true),
});

/**
 * Waits for a user with a role and a configured database, however late that happens. Without them
 * nothing is requested, so there is nothing to fail. Must run in an injection context.
 */
export function userDataReady(): Observable<Me> {
  const me: MeService = inject(MeService);
  const ready: Observable<Me> = toObservable(me.me).pipe(
    filter((value: Me | null): value is Me => value !== null && landingOf(value) === 'app'),
    take(1),
  );
  // The failure is kept in `me.error`, which the user menu shows.
  me.load().subscribe({ error: (): void => undefined });
  return ready;
}
