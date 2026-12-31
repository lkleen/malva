import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
  type Signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { Me, UserError } from '@malva/shared/contracts/user';
import { switchMap, tap } from 'rxjs';
import type { TranslationKey } from '../../core/models/translation.model';
import { ApiService } from '../../core/services/api.service';
import { LocaleService } from '../../core/services/locale.service';
import { MeService } from '../../core/services/me.service';
import { TranslationService } from '../../core/services/translation.service';
import { landingOf, type Landing } from '../../core/utils/access';
import { requestFailureOf, type RequestFailure } from '../../core/utils/trace-id';
import { userErrorOf } from '../../core/utils/user-errors';
import { TraceIdComponent } from '../../shared/components/trace-id/trace-id.component';
import { FullPageLoadService } from '../import/full-page-load.service';

/**
 * - `request` — no role, and one can be asked for;
 * - `requested` — asked, no owner has answered yet;
 * - `database` — a role, but an owner has to set up or fix the database connection;
 * - `singleUser` — the local or demo installation, where nobody else can be given access.
 */
type AccessState = 'request' | 'requested' | 'database' | 'singleUser';

const TEXTS: Record<
  AccessState,
  { readonly title: TranslationKey; readonly text: TranslationKey }
> = {
  request: { title: 'access.request.title', text: 'access.request.text' },
  requested: { title: 'access.requested.title', text: 'access.requested.text' },
  database: { title: 'access.database.title', text: 'access.database.text' },
  singleUser: { title: 'access.singleUser.title', text: 'access.singleUser.text' },
};

/** Why the request or the check did not go through. */
interface AccessFailure extends RequestFailure {
  readonly key: TranslationKey;
}

/** The page of a signed-in user who cannot use the app yet. */
@Component({
  selector: 'app-access',
  templateUrl: './access.component.html',
  styleUrl: './access.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TraceIdComponent],
})
export class AccessComponent {
  private readonly api = inject(ApiService);
  private readonly me = inject(MeService);
  private readonly pageLoad = inject(FullPageLoadService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly locale = inject(LocaleService).locale;
  protected readonly i18n = inject(TranslationService);

  protected readonly texts: typeof TEXTS = TEXTS;
  protected readonly user: Signal<string | null> = this.me.user;
  protected readonly busy = signal<'request' | 'check' | null>(null);
  protected readonly failure = signal<AccessFailure | null>(null);
  /** The last check found nothing new. */
  protected readonly unchanged = signal<boolean>(false);

  protected readonly state: Signal<AccessState | null> = computed((): AccessState | null => {
    const me: Me | null = this.me.me();
    if (me === null) return null;
    if (me.role !== null) return 'database';
    if (me.dataSource !== 'postgres') return 'singleUser';
    return me.accessRequested ? 'requested' : 'request';
  });

  protected request(): void {
    if (this.busy() !== null) return;
    this.start('request');
    let sent = false;
    this.api
      .requestAccess()
      .pipe(
        tap((): void => {
          sent = true;
        }),
        switchMap(() => this.me.refresh()),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (me: Me): void => {
          this.busy.set(null);
          this.moveOn(me);
        },
        error: (failure: unknown): void =>
          this.fail(failure, sent ? 'access.error.refresh' : this.requestErrorKey(failure)),
      });
  }

  protected check(): void {
    if (this.busy() !== null) return;
    this.start('check');
    this.me
      .refresh()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (me: Me): void => {
          this.busy.set(null);
          if (!this.moveOn(me)) this.unchanged.set(true);
        },
        error: (failure: unknown): void => this.fail(failure, 'access.error.check'),
      });
  }

  private start(action: 'request' | 'check'): void {
    this.busy.set(action);
    this.failure.set(null);
    this.unchanged.set(false);
  }

  private fail(failure: unknown, key: TranslationKey): void {
    this.busy.set(null);
    this.failure.set({ key, ...requestFailureOf(failure) });
  }

  private requestErrorKey(failure: unknown): TranslationKey {
    const code: UserError['error'] | null = userErrorOf(failure);
    return code === 'demo-mode' || code === 'local-mode'
      ? 'access.singleUser.text'
      : 'access.error.request';
  }

  /** Opens the app or the setup once the user may. A full load, so that everything starts fresh. */
  private moveOn(me: Me): boolean {
    const landing: Landing = landingOf(me);
    if (landing === 'access') return false;
    this.pageLoad.load(`/${this.locale()}/${landing === 'app' ? 'overview' : 'setup'}`);
    return true;
  }
}
