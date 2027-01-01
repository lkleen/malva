import {
  DestroyRef,
  type EffectRef,
  Injectable,
  type Signal,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, type ParamMap, Router } from '@angular/router';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import { FinanceStore } from '../../core/finance/finance.store';
import { SelectionStore } from '../../core/finance/selection.store';
import { MeService } from '../../core/services/me.service';
import { DockingController } from '../../shared/docking/docking.controller';
import { ConnectionEditor } from '../panels/connection-panel/connection-editor';
import { BankConnectionsService } from './bank-connections.service';
import { BankSyncs } from './bank-syncs.service';
import { SYNC_PANEL_ID } from './connection-link';

/** Where a command of the user continues in the sync panel. */
export type SyncPart = 'title' | 'pin';

const ID_PATTERN: RegExp = /^\d+$/;

/**
 * What the parts of the bank connections view do together: choosing a connection, starting its sync
 * in the sync panel, adding a connection, and following a link to one. Provided by the view.
 */
@Injectable()
export class BankConnectionsView {
  private readonly bankConnections = inject(BankConnectionsService);
  private readonly syncs = inject(BankSyncs);
  private readonly finance = inject(FinanceStore);
  private readonly selection = inject(SelectionStore);
  private readonly me = inject(MeService);
  private readonly editor = inject(ConnectionEditor);
  private readonly docking = inject(DockingController);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  private readonly setupOpen = signal<boolean>(false);
  /** The sync panel is wanted; it can only be shown once docking is ready. */
  private readonly syncWanted = signal<boolean>(false);
  private readonly link: Signal<ParamMap> = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  /** The link that is being followed, so that a reload of the list does not follow it twice. */
  private followed: ParamMap | null = null;
  /** What was chosen before a connection is added. */
  private before: number | null = null;

  /** The wizard takes the place of the list. */
  readonly adding = this.setupOpen.asReadonly();
  /** Set by a command, cleared by the sync panel once it has moved the focus. */
  readonly focusRequest = signal<SyncPart | null>(null);
  /** The wizard was cancelled: the focus goes back to the button that opened it. */
  readonly focusAdd = signal<boolean>(false);

  constructor() {
    const chosenId: Signal<number | null> = computed<number | null>(
      () => this.editor.connection()?.id ?? null,
    );
    effect((): void => {
      const id: number | null = chosenId();
      if (id !== null && this.me.canEdit()) {
        untracked((): void => this.bankConnections.loadState(id));
      }
    });
    // The page opens with a connection in its panels: the one chosen before, else the first.
    const opening: EffectRef = effect((): void => {
      const connections: readonly BankConnection[] | null = this.bankConnections.connections();
      if (connections === null) return;
      opening.destroy();
      untracked((): void => {
        const first: BankConnection | undefined = connections[0];
        if (this.editor.connection() !== null || first === undefined || this.setupOpen()) return;
        // Nothing is being edited yet, so there is nothing to ask about.
        this.selection.connectionId.set(first.id);
      });
    });
    effect((): void => {
      if (!this.syncWanted() || !this.docking.ready()) return;
      untracked((): void => {
        this.syncWanted.set(false);
        this.docking.showPanel(SYNC_PANEL_ID);
      });
    });
    effect((): void => {
      const link: ParamMap = this.link();
      if (!link.has('connection') && !link.has('panel')) return;
      // A navigation that is still going would be cancelled by cleaning up the address.
      if (this.router.currentNavigation() !== null) return;
      if (!this.docking.ready() || this.bankConnections.connections() === null) return;
      if (link === this.followed) return;
      this.followed = link;
      untracked((): void => void this.follow(link));
    });
    // Only an owner may set up a connection; closing the wizard cancels the setup.
    effect((): void => {
      if (!this.me.isOwner()) untracked((): void => this.setupOpen.set(false));
    });
  }

  choose(connection: BankConnection): Promise<boolean> {
    this.focusRequest.set(null);
    return this.editor.select(connection.id);
  }

  /**
   * "Sync now" and "Enter TAN": shows the connection in the sync panel and starts its sync there,
   * or asks for the PIN first. A sync that is going is only shown.
   */
  async sync(connection: BankConnection): Promise<void> {
    if (!(await this.choose(connection)) || this.destroyRef.destroyed) return;
    this.syncWanted.set(true);
    // As it is now: the user may have taken a while to answer about unsaved input.
    const current: BankConnection = this.bankConnections.connection(connection.id);
    this.syncs.syncNow(current);
    if (this.syncs.asksPin(current)) this.focusRequest.set('pin');
  }

  async startAdding(): Promise<void> {
    const before: number | null = this.selection.connectionId();
    if (!(await this.editor.select(null)) || this.destroyRef.destroyed) return;
    this.before = before;
    this.setupOpen.set(true);
  }

  async cancelAdding(): Promise<void> {
    this.setupOpen.set(false);
    this.focusAdd.set(true);
    // A link may have chosen another one meanwhile.
    if (this.selection.connectionId() === null) await this.editor.select(this.before);
  }

  /** The connection exists and its first sync has started: shows it. */
  async finishAdding(id: number): Promise<void> {
    this.setupOpen.set(false);
    this.bankConnections.watch(id);
    this.bankConnections.reload();
    this.finance.reload();
    if (!(await this.editor.select(id)) || this.destroyRef.destroyed) return;
    this.syncWanted.set(true);
    this.focusRequest.set('title');
  }

  private async follow(link: ParamMap): Promise<void> {
    const id: number | null = this.linkedId(link);
    // A connection that is gone is ignored, like a link without one.
    const chosen: boolean = id === null || (await this.editor.select(id));
    if (this.destroyRef.destroyed) return;
    if (id !== null && chosen && link.get('panel') === SYNC_PANEL_ID) this.syncWanted.set(true);
    // Without the parameters the same link works again. Another one may have come meanwhile.
    if (this.link() !== link) return;
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { connection: null, panel: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private linkedId(link: ParamMap): number | null {
    const value: string | null = link.get('connection');
    if (value === null || !ID_PATTERN.test(value)) return null;
    const id: number = Number(value);
    return this.bankConnections
      .connections()
      ?.some((connection: BankConnection): boolean => connection.id === id)
      ? id
      : null;
  }
}
