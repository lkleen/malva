import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type {
  BankAccountLinkRequest,
  BankAccountProposal,
  BankConnection,
  BankConnectionSettings,
} from '@malva/shared/contracts/bank-connections';
import { firstValueFrom } from 'rxjs';
import { DraftGuard } from '../../../core/drafts/draft-guard';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { ApiService } from '../../../core/services/api.service';
import { MeService } from '../../../core/services/me.service';
import { DockingController } from '../../../shared/docking/docking.controller';
import {
  defaultLinks,
  duplicateTargets,
} from '../../bank-connections/account-links/account-links.component';
import {
  bankConnectionFailureOf,
  type BankConnectionFailure,
} from '../../bank-connections/bank-connection-errors';
import { BankConnectionsService } from '../../bank-connections/bank-connections.service';

/** The panel's id in the layout of every view that offers it. */
export const CONNECTION_PANEL_ID = 'connection';

/** Where a command wants the user to continue. */
export type ConnectionPart = 'title' | 'pin';

interface SettingsDraft {
  readonly id: number;
  /** The stored values the edit started from. */
  readonly base: BankConnectionSettings;
  readonly next: BankConnectionSettings;
}

interface LinksDraft {
  readonly id: number;
  readonly proposals: readonly BankAccountProposal[];
  readonly base: readonly BankAccountLinkRequest[];
  readonly next: readonly BankAccountLinkRequest[];
}

function settingsOf(connection: BankConnection): BankConnectionSettings {
  return {
    sync_interval: connection.sync_interval,
    tan_method: connection.tan_method,
    tan_medium: connection.tan_medium,
  };
}

function sameSettings(a: BankConnectionSettings, b: BankConnectionSettings): boolean {
  return (
    a.sync_interval === b.sync_interval &&
    a.tan_method === b.tan_method &&
    a.tan_medium === b.tan_medium
  );
}

/**
 * What the connection panel edits: the settings and the linked accounts of the chosen connection.
 * Provided by the view, so the input survives moving, hiding and closing the panel. The PIN is
 * deliberately not here: it lives only in its field.
 */
@Injectable()
export class ConnectionEditor {
  private readonly api = inject(ApiService);
  private readonly bankConnections = inject(BankConnectionsService);
  private readonly finance = inject(FinanceStore);
  private readonly selection = inject(SelectionStore);
  private readonly guard = inject(DraftGuard);
  private readonly docking = inject(DockingController);
  private readonly me = inject(MeService);

  private readonly settingsDraft = signal<SettingsDraft | null>(null);
  private readonly linksDraft = signal<LinksDraft | null>(null);
  private running: Promise<boolean> | null = null;

  /** `null` when none is chosen or it was removed. */
  readonly connection = computed<BankConnection | null>(() => {
    const id: number | null = this.selection.connectionId();
    return (
      this.bankConnections
        .connections()
        ?.find((candidate: BankConnection): boolean => candidate.id === id) ?? null
    );
  });

  /** What the form shows: the draft, else the stored settings. */
  readonly settings = computed<BankConnectionSettings | null>(() => {
    const connection: BankConnection | null = this.connection();
    if (connection === null) return null;
    const draft: SettingsDraft | null = this.settingsDraft();
    return draft?.id === connection.id ? draft.next : settingsOf(connection);
  });
  readonly settingsDirty = computed<boolean>(() => {
    const draft: SettingsDraft | null = this.settingsDraft();
    return (
      draft !== null && draft.id === this.connection()?.id && !sameSettings(draft.base, draft.next)
    );
  });
  readonly settingsSaved = signal<boolean>(false);
  readonly settingsFailure = signal<BankConnectionFailure | null>(null);
  readonly canSaveSettings = computed<boolean>(
    () =>
      this.settingsDirty() &&
      !this.saving() &&
      (this.settings()?.sync_interval === 'off' || this.connection()?.has_pin === true),
  );

  /** The bank's accounts while their links are being changed, else `null`. */
  readonly proposals = computed<readonly BankAccountProposal[] | null>(
    () => this.ownLinks()?.proposals ?? null,
  );
  readonly links = computed<readonly BankAccountLinkRequest[]>(() => this.ownLinks()?.next ?? []);
  readonly linksValid = computed<boolean>(() => duplicateTargets(this.links()).size === 0);
  readonly linksLoading = signal<boolean>(false);
  readonly linksFailure = signal<BankConnectionFailure | null>(null);

  readonly saving = signal<boolean>(false);
  /** Set by a command, cleared by the panel once it has moved the focus. */
  readonly focusRequest = signal<ConnectionPart | null>(null);

  private readonly ownLinks = computed<LinksDraft | null>(() => {
    const draft: LinksDraft | null = this.linksDraft();
    return draft !== null && draft.id === this.connection()?.id ? draft : null;
  });
  private readonly linksDirty = computed<boolean>(() => {
    const draft: LinksDraft | null = this.ownLinks();
    return draft !== null && JSON.stringify(draft.base) !== JSON.stringify(draft.next);
  });

  constructor() {
    const unregister: () => void = this.guard.register({
      subject: computed<string>(() => this.connection()?.bank_name ?? ''),
      dirty: computed<boolean>(() => this.settingsDirty() || this.linksDirty()),
      saving: this.saving,
      save: (): Promise<boolean> => this.saveAll(),
      discard: (): void => this.discard(),
    });
    inject(DestroyRef).onDestroy(unregister);
    // Input that can no longer be saved must not keep the user on the page.
    effect((): void => {
      if (!this.me.isOwner()) untracked((): void => this.discard());
    });
  }

  /** Makes a connection (or none) the chosen one, unless the user wants to keep editing. */
  async select(id: number | null): Promise<boolean> {
    if (id === this.selection.connectionId()) return true;
    if (!(await this.guard.mayLeave())) return false;
    this.discard();
    this.selection.connectionId.set(id);
    return true;
  }

  /** Shows the connection in the panel, ready for input. */
  async open(id: number, part: ConnectionPart): Promise<void> {
    if (!(await this.select(id))) return;
    // An account of another bank beside it would be misleading.
    if (this.selection.account()?.bank_connection_id !== id) this.selection.accountId.set(null);
    this.docking.showPanel(CONNECTION_PANEL_ID);
    this.focusRequest.set(part);
  }

  editSettings(change: Partial<BankConnectionSettings>): void {
    const connection: BankConnection = this.required();
    const draft: SettingsDraft | null = this.settingsDraft();
    const base: BankConnectionSettings =
      draft?.id === connection.id ? draft.base : settingsOf(connection);
    const current: BankConnectionSettings = draft?.id === connection.id ? draft.next : base;
    this.settingsSaved.set(false);
    this.settingsDraft.set({ id: connection.id, base, next: { ...current, ...change } });
  }

  discardSettings(): void {
    this.settingsDraft.set(null);
    this.settingsSaved.set(false);
    this.settingsFailure.set(null);
  }

  /** Resolves to whether it was saved. */
  saveSettings(): Promise<boolean> {
    if (!this.canSaveSettings()) return Promise.resolve(false);
    return this.run((): Promise<boolean> => this.sendSettings());
  }

  /** Asks the bank's stored data which accounts there are, to choose what each syncs into. */
  async editLinks(): Promise<void> {
    const id: number = this.required().id;
    this.linksLoading.set(true);
    this.linksFailure.set(null);
    try {
      const proposals: BankAccountProposal[] = await firstValueFrom(
        this.api.getBankConnectionAccounts(id),
      );
      const links: readonly BankAccountLinkRequest[] = defaultLinks(proposals);
      // Another connection may have been chosen meanwhile.
      if (id === this.connection()?.id) {
        this.linksDraft.set({ id, proposals, base: links, next: links });
      }
    } catch (cause: unknown) {
      if (id === this.connection()?.id) this.linksFailure.set(bankConnectionFailureOf(cause));
    } finally {
      this.linksLoading.set(false);
    }
  }

  changeLinks(next: readonly BankAccountLinkRequest[]): void {
    const draft: LinksDraft | null = this.ownLinks();
    if (draft === null) throw new Error('the links are not being edited');
    this.linksDraft.set({ ...draft, next });
  }

  discardLinks(): void {
    this.linksDraft.set(null);
    this.linksFailure.set(null);
  }

  /** Resolves to whether they were saved. */
  saveLinks(): Promise<boolean> {
    if (this.ownLinks() === null || !this.linksValid() || this.saving()) {
      return Promise.resolve(false);
    }
    return this.run((): Promise<boolean> => this.sendLinks());
  }

  private discard(): void {
    this.discardSettings();
    this.discardLinks();
  }

  private async saveAll(): Promise<boolean> {
    if (this.running !== null) return this.running;
    if (this.settingsDirty() && !(await this.saveSettings())) return false;
    return !this.linksDirty() || (await this.saveLinks());
  }

  private run(save: () => Promise<boolean>): Promise<boolean> {
    this.saving.set(true);
    this.running = save().finally((): void => {
      this.running = null;
      this.saving.set(false);
    });
    return this.running;
  }

  private async sendSettings(): Promise<boolean> {
    const draft: SettingsDraft | null = this.settingsDraft();
    if (draft === null) throw new Error('no settings to save');
    this.settingsFailure.set(null);
    try {
      this.bankConnections.store(
        await firstValueFrom(
          this.api.updateBankConnectionSettings(draft.id, {
            expected: draft.base,
            next: draft.next,
          }),
        ),
      );
      this.settingsDraft.set(null);
      this.settingsSaved.set(true);
      return true;
    } catch (cause: unknown) {
      const failure: BankConnectionFailure = bankConnectionFailureOf(cause);
      this.settingsFailure.set(failure);
      if (failure.code === 'conflict') await this.showStored();
      return false;
    }
  }

  private async sendLinks(): Promise<boolean> {
    const draft: LinksDraft | null = this.ownLinks();
    if (draft === null) throw new Error('no links to save');
    this.linksFailure.set(null);
    try {
      await firstValueFrom(this.api.updateBankConnectionAccounts(draft.id, { links: draft.next }));
      this.linksDraft.set(null);
      this.finance.reload();
      return true;
    } catch (cause: unknown) {
      this.linksFailure.set(bankConnectionFailureOf(cause));
      return false;
    }
  }

  /** After a `409`: show the stored settings again, so the user decides on the current state. */
  private async showStored(): Promise<void> {
    try {
      await firstValueFrom(this.bankConnections.refresh());
      this.settingsDraft.set(null);
      this.settingsFailure.set({
        code: null,
        key: 'bankConnections.settings.conflictReloaded',
        traceId: null,
      });
    } catch (cause: unknown) {
      this.settingsFailure.set(bankConnectionFailureOf(cause));
    }
  }

  private required(): BankConnection {
    const connection: BankConnection | null = this.connection();
    if (connection === null) throw new Error('no bank connection is chosen');
    return connection;
  }
}
