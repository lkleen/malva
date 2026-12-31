import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Dialog, type DialogRef } from '@angular/cdk/dialog';
import { NgTemplateOutlet, formatDate } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { AppUser, Role } from '@malva/shared/contracts/user';
import { Observable, Subject, catchError, map, of, switchMap } from 'rxjs';
import type { TranslationKey } from '../../../core/models/translation.model';
import { ApiService } from '../../../core/services/api.service';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { userErrorOf } from '../../../core/utils/user-errors';
import { traceIdOf } from '../../../core/utils/trace-id';
import { DataTableCellDirective } from '../../../shared/components/data-table/data-table-cell.directive';
import { DataTableComponent } from '../../../shared/components/data-table/data-table.component';
import {
  colDef,
  type DataTableColDef,
  type DataTableOptions,
} from '../../../shared/components/data-table/data-table.model';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import {
  APP_DIALOG_BACKDROP_CLASS,
  APP_DIALOG_PANEL_CLASS,
} from '../../../shared/dialog/dialog-classes';
import {
  CONFIRM_DIALOG_TITLE_ID,
  ConfirmDialogComponent,
  type ConfirmDialogData,
} from './confirm-dialog.component';
import { changeFailureOf, loadFailureOf, type UsersFailure } from './users-errors';

const ROLES: readonly Role[] = ['viewer', 'editor', 'owner'];
/** What a request is granted unless the owner picks more. */
const DEFAULT_ROLE: Role = 'viewer';

const ROLE_KEYS: Record<Role, TranslationKey> = {
  owner: 'settings.users.role.owner',
  editor: 'settings.users.role.editor',
  viewer: 'settings.users.role.viewer',
};

interface Change {
  readonly username: string;
  /** The role the user has afterwards; `null`: declined or removed. */
  readonly role: Role | null;
  readonly doneKey: TranslationKey;
}

type ListResult = { readonly users: readonly AppUser[] } | { readonly failure: unknown };

function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/**
 * Settings tab for owners: answer access requests, change roles and remove users. A row is busy from
 * the click until the list has been loaded again, so nothing can be sent twice.
 */
@Component({
  selector: 'app-users-tab',
  templateUrl: './users-tab.component.html',
  styleUrl: './users-tab.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, DataTableCellDirective, NgTemplateOutlet, TraceIdComponent],
})
export class UsersTabComponent {
  private readonly api = inject(ApiService);
  private readonly me = inject(MeService);
  private readonly dialog = inject(Dialog);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly locale = inject(LocaleService).locale;
  protected readonly i18n = inject(TranslationService);

  private readonly requestsHeading = viewChild<ElementRef<HTMLElement>>('requestsHeading');
  private readonly usersHeading = viewChild<ElementRef<HTMLElement>>('usersHeading');

  protected readonly roles: readonly Role[] = ROLES;
  protected readonly users = signal<readonly AppUser[] | null>(null);
  protected readonly loadError = signal<UsersFailure | null>(null);
  protected readonly changeError = signal<UsersFailure | null>(null);
  protected readonly requests = computed<readonly AppUser[]>(() =>
    (this.users() ?? []).filter((user: AppUser): boolean => user.role === null),
  );
  protected readonly members = computed<readonly AppUser[]>(() =>
    (this.users() ?? []).filter((user: AppUser): boolean => user.role !== null),
  );
  private readonly busy = signal<ReadonlySet<string>>(new Set<string>());
  /** Picked in a role picker, not saved yet; without an entry the stored role is shown. */
  private readonly picked = signal<ReadonlyMap<string, Role>>(new Map<string, Role>());
  /** Rows whose change is answered; the next list releases them. */
  private readonly answered = new Set<string>();
  private readonly reload$ = new Subject<void>();

  private readonly userColumn: DataTableColDef<AppUser> = colDef<AppUser, string>({
    colId: 'username',
    headerKey: 'settings.users.column.user',
    cellRenderer: 'user',
    filter: false,
  });
  private readonly actionsColumn: DataTableColDef<AppUser> = colDef<AppUser, string>({
    colId: 'actions',
    headerKey: 'settings.users.column.actions',
    valueGetter: (user: AppUser): string => user.username,
    cellRenderer: 'actions',
    filter: false,
    sortable: false,
  });
  private readonly roleColumn: DataTableColDef<AppUser> = colDef<AppUser, Role | null>({
    colId: 'role',
    headerKey: 'settings.users.column.role',
    cellRenderer: 'role',
    filter: false,
    sortable: false,
  });
  protected readonly requestColumns: readonly DataTableColDef<AppUser>[] = [
    this.userColumn,
    colDef<AppUser, string | null>({
      colId: 'requestedAt',
      headerKey: 'settings.users.column.requested',
      valueFormatter: (value: string | null): string => this.formatRequested(value),
      filter: false,
    }),
    this.roleColumn,
    this.actionsColumn,
  ];
  protected readonly memberColumns: readonly DataTableColDef<AppUser>[] = [
    this.userColumn,
    this.roleColumn,
    this.actionsColumn,
  ];
  protected readonly requestOptions: DataTableOptions<AppUser> = this.tableOptions(
    'settings.users.requests.empty',
  );
  protected readonly memberOptions: DataTableOptions<AppUser> = this.tableOptions(
    'settings.users.members.empty',
  );

  constructor() {
    // `switchMap`: an older answer can never replace a newer one.
    this.reload$
      .pipe(
        switchMap((): Observable<ListResult> =>
          this.api.getUsers().pipe(
            map((users: AppUser[]): ListResult => ({ users })),
            catchError((failure: unknown): Observable<ListResult> => of({ failure })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((result: ListResult): void => this.apply(result));
    this.reload$.next();
  }

  protected reload(): void {
    this.reload$.next();
  }

  /** The table's cell context is untyped. */
  protected asUser(row: unknown): AppUser {
    if (typeof row !== 'object' || row === null || !('username' in row)) {
      throw new Error('users cell: expected a user');
    }
    return row as AppUser;
  }

  protected roleName(role: Role): string {
    return this.i18n.t(ROLE_KEYS[role]);
  }

  protected isSelf(user: AppUser): boolean {
    return user.username === this.me.user();
  }

  protected isBusy(user: AppUser): boolean {
    return this.busy().has(user.username);
  }

  protected shownRole(user: AppUser): Role {
    return this.picked().get(user.username) ?? user.role ?? DEFAULT_ROLE;
  }

  protected pick(user: AppUser, event: Event): void {
    const value: string = (event.target as HTMLSelectElement).value;
    if (!isRole(value)) throw new Error(`Unknown role: ${value}`);
    this.picked.update((picked: ReadonlyMap<string, Role>) =>
      new Map(picked).set(user.username, value),
    );
  }

  protected grant(user: AppUser): void {
    if (this.isBusy(user)) return;
    const role: Role = this.shownRole(user);
    const change: Change = {
      username: user.username,
      role,
      doneKey: 'settings.users.done.role',
    };
    this.lock(user.username);
    if (role === 'owner') this.confirmOwner(change);
    else this.send(change);
  }

  protected decline(user: AppUser): void {
    if (this.isBusy(user)) return;
    this.lock(user.username);
    this.send({ username: user.username, role: null, doneKey: 'settings.users.done.declined' });
  }

  protected changeRole(user: AppUser): void {
    const role: Role = this.shownRole(user);
    if (this.isBusy(user) || role === user.role) return;
    const change: Change = {
      username: user.username,
      role,
      doneKey: 'settings.users.done.role',
    };
    this.lock(user.username);
    if (role === 'owner') this.confirmOwner(change);
    else if (this.isSelf(user) && user.role === 'owner') {
      this.confirm(change, {
        title: this.i18n.t('settings.users.confirm.selfTitle'),
        text: this.i18n.t('settings.users.confirm.selfText', { role: this.roleName(role) }),
        confirmLabel: this.i18n.t('settings.users.confirm.selfButton'),
      });
    } else this.send(change);
  }

  protected remove(user: AppUser): void {
    if (this.isBusy(user)) return;
    const self: boolean = this.isSelf(user);
    this.lock(user.username);
    this.confirm(
      { username: user.username, role: null, doneKey: 'settings.users.done.removed' },
      {
        title: this.i18n.t('settings.users.confirm.removeTitle', { user: user.username }),
        text: this.i18n.t(
          self ? 'settings.users.confirm.removeSelfText' : 'settings.users.confirm.removeText',
          { user: user.username },
        ),
        confirmLabel: this.i18n.t('settings.users.remove'),
      },
    );
  }

  private confirmOwner(change: Change): void {
    this.confirm(change, {
      title: this.i18n.t('settings.users.confirm.ownerTitle', { user: change.username }),
      text: this.i18n.t('settings.users.confirm.ownerText', { user: change.username }),
      confirmLabel: this.i18n.t('settings.users.confirm.ownerButton'),
    });
  }

  private confirm(change: Change, data: ConfirmDialogData): void {
    const ref: DialogRef<boolean, ConfirmDialogComponent> = this.dialog.open<
      boolean,
      ConfirmDialogData,
      ConfirmDialogComponent
    >(ConfirmDialogComponent, {
      data,
      ariaLabelledBy: CONFIRM_DIALOG_TITLE_ID,
      panelClass: APP_DIALOG_PANEL_CLASS,
      backdropClass: APP_DIALOG_BACKDROP_CLASS,
    });
    const unregister: () => void = this.destroyRef.onDestroy((): void => ref.close(false));
    ref.closed.subscribe((confirmed: boolean | undefined): void => {
      if (this.destroyRef.destroyed) return;
      unregister();
      if (confirmed) this.send(change);
      else this.release([change.username]);
    });
  }

  /**
   * Not cancelled when the tab closes: a change of the own role must still reach `MeService`.
   */
  private send(change: Change): void {
    this.changeError.set(null);
    const request: Observable<void> =
      change.role === null
        ? this.api.removeUser(change.username)
        : this.api.setUserRole(change.username, { role: change.role });
    request.subscribe({
      next: (): void => this.succeeded(change),
      error: (failure: unknown): void => this.failed(change.username, failure),
    });
  }

  private succeeded(change: Change): void {
    void this.announcer.announce(
      this.i18n.t(change.doneKey, {
        user: change.username,
        role: change.role === null ? '' : this.roleName(change.role),
      }),
    );
    if (change.username === this.me.user() && change.role !== 'owner') {
      // No longer an owner: the list is closed now. The tabs and guards follow the new role.
      this.me.refresh().subscribe({
        error: (failure: unknown): void => {
          this.changeError.set({
            key: 'settings.users.error.refresh',
            user: change.username,
            traceId: traceIdOf(failure),
          });
          this.release([change.username]);
        },
      });
      return;
    }
    this.reloadAfter(change.username);
  }

  private failed(username: string, failure: unknown): void {
    this.changeError.set(changeFailureOf(failure, username));
    // The picker shows the stored role again.
    this.unpick([username]);
    const code: string | null = userErrorOf(failure);
    // Without the right to list users a reload would only fail; the interceptor reloads the role.
    if (code === 'role-not-sufficient' || code === 'access-required') this.release([username]);
    else this.reloadAfter(username);
  }

  private reloadAfter(username: string): void {
    if (this.destroyRef.destroyed) return;
    this.answered.add(username);
    this.reload$.next();
  }

  private apply(result: ListResult): void {
    const answered: readonly string[] = [...this.answered];
    this.answered.clear();
    if ('failure' in result) {
      this.loadError.set(loadFailureOf(result.failure));
    } else {
      this.keepFocus(answered);
      this.users.set(result.users);
      this.loadError.set(null);
    }
    this.release(answered);
  }

  /** A row that leaves its table takes the focus with it: put it on that table's heading. */
  private keepFocus(answered: readonly string[]): void {
    const before: AppUser | undefined = this.users()?.find((user: AppUser): boolean =>
      answered.includes(user.username),
    );
    if (before === undefined) return;
    const heading = before.role === null ? this.requestsHeading : this.usersHeading;
    afterNextRender(
      (): void => {
        if (document.activeElement === document.body) heading()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  private lock(username: string): void {
    this.busy.update((busy: ReadonlySet<string>) => new Set(busy).add(username));
  }

  private release(usernames: readonly string[]): void {
    this.busy.update(
      (busy: ReadonlySet<string>) =>
        new Set([...busy].filter((name: string): boolean => !usernames.includes(name))),
    );
    this.unpick(usernames);
  }

  private unpick(usernames: readonly string[]): void {
    this.picked.update(
      (picked: ReadonlyMap<string, Role>) =>
        new Map([...picked].filter(([name]: [string, Role]): boolean => !usernames.includes(name))),
    );
  }

  private formatRequested(value: string | null): string {
    if (value === null) throw new Error('An access request without requestedAt');
    return formatDate(value, 'medium', this.locale());
  }

  private tableOptions(emptyKey: TranslationKey): DataTableOptions<AppUser> {
    return {
      getRowId: (user: AppUser): string => user.username,
      emptyKey,
      defaultSort: [{ colId: 'username', order: 1 }],
      quickFilter: false,
      pagination: false,
      scrollHeight: false,
      columnReorder: false,
      columnResize: false,
    };
  }
}
