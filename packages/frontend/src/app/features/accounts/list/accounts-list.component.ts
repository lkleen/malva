import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  BankConnection,
  BankConnectionPauseReason,
  SyncInterval,
} from '@malva/shared/contracts/bank-connections';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import type { TranslationKey } from '../../../core/models/translation.model';
import { ClockService } from '../../../core/services/clock.service';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import type { RequestFailure } from '../../../core/utils/trace-id';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { BankConnectionsService } from '../../bank-connections/bank-connections.service';
import { BankSyncs } from '../../bank-connections/bank-syncs.service';
import { isOutdated } from '../../bank-connections/sync-age';
import { ConnectionEditor } from '../../panels/connection-panel/connection-editor';
import { AccountRowComponent } from '../account-row/account-row.component';

const INTERVAL_LABEL_KEYS: Record<SyncInterval, TranslationKey> = {
  off: 'accounts.connections.interval.off',
  '6h': 'accounts.connections.interval.6h',
  daily: 'accounts.connections.interval.daily',
  weekly: 'accounts.connections.interval.weekly',
};

const PAUSE_LABEL_KEYS: Record<BankConnectionPauseReason, TranslationKey> = {
  'tan-required': 'accounts.connections.paused.tan',
  'consent-expired': 'accounts.connections.paused.tan',
  'pin-rejected': 'accounts.connections.paused.pin',
};

/** The accounts of one connection; `connection` is `null` for accounts without one. */
interface AccountGroup {
  readonly connection: BankConnection | null;
  readonly accounts: readonly AccountRow[];
}

/**
 * The accounts view's main panel: the accounts by bank connection. A click chooses an account for the
 * panels around.
 */
@Component({
  selector: 'app-accounts-list',
  templateUrl: './accounts-list.component.html',
  styleUrl: './accounts-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountRowComponent, DatePipe, TraceIdComponent],
})
export class AccountsListComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly syncs = inject(BankSyncs);
  protected readonly editor = inject(ConnectionEditor);
  protected readonly selection = inject(SelectionStore);
  protected readonly canEdit = inject(MeService).canEdit;
  protected readonly isOwner = inject(MeService).isOwner;
  private readonly finance = inject(FinanceStore);
  private readonly bankConnections = inject(BankConnectionsService);
  private readonly clock = inject(ClockService);

  protected readonly intervalLabelKeys: Record<SyncInterval, TranslationKey> = INTERVAL_LABEL_KEYS;
  protected readonly pauseLabelKeys: Record<BankConnectionPauseReason, TranslationKey> =
    PAUSE_LABEL_KEYS;

  /**
   * One group per connection in API order (also when it has no accounts), then the accounts
   * without a connection. Without any connection a single header-less group.
   */
  protected readonly groups = computed<readonly AccountGroup[]>(() => {
    const accounts: readonly AccountRow[] = this.finance.accounts();
    const groups: AccountGroup[] = this.connections().map((connection: BankConnection) => ({
      connection,
      accounts: accounts.filter(
        (account: AccountRow) => account.bank_connection_id === connection.id,
      ),
    }));
    const unlinked: readonly AccountRow[] = accounts.filter(
      (account: AccountRow) => account.bank_connection_id === null,
    );
    if (unlinked.length > 0) groups.push({ connection: null, accounts: unlinked });
    return groups;
  });
  protected readonly hasHeaders = computed<boolean>(() => this.connections().length > 0);

  /** Nothing can be shown. */
  protected readonly error = computed<RequestFailure | null>(
    () =>
      this.finance.error() ??
      (this.bankConnections.connections() === null ? this.bankConnections.refreshError() : null),
  );
  protected readonly loading = computed<boolean>(
    () => this.finance.loading() || this.bankConnections.connections() === null,
  );
  /** What is shown may be outdated. */
  protected readonly staleError = this.bankConnections.refreshError;

  private readonly connections = computed<readonly BankConnection[]>(
    () => this.bankConnections.connections() ?? [],
  );

  protected isSyncing(connection: BankConnection): boolean {
    return this.bankConnections.syncStates().has(connection.id);
  }

  protected isOutdated(connection: BankConnection): boolean {
    return isOutdated(connection, this.clock.now());
  }

  /** Its connection comes along, unless the user wants to keep editing the current one. */
  protected async choose(account: AccountRow): Promise<void> {
    if (!(await this.editor.select(account.bank_connection_id))) return;
    this.selection.accountId.set(account.id);
  }
}
