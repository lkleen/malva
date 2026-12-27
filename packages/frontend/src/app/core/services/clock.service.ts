import { DestroyRef, Injectable, NgZone, inject, signal } from '@angular/core';

const TICK_MS: number = 60 * 1000;

/** The current time as a signal, so that what depends on it changes while a page stays open. */
@Injectable({ providedIn: 'root' })
export class ClockService {
  private readonly current = signal<number>(Date.now());
  /** Milliseconds since the epoch, at most a minute old. */
  readonly now = this.current.asReadonly();

  constructor() {
    // Outside the zone: a running interval would keep the app from ever being stable.
    const timer: ReturnType<typeof setInterval> = inject(NgZone).runOutsideAngular(() =>
      setInterval((): void => this.current.set(Date.now()), TICK_MS),
    );
    inject(DestroyRef).onDestroy((): void => clearInterval(timer));
  }
}
