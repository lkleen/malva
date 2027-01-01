import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import type {
  BankConnection,
  BankConnectionPauseReason,
} from '@malva/shared/contracts/bank-connections';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import type { TranslationKey } from '../../../core/models/translation.model';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';
import { TraceIdComponent } from '../../../shared/components/trace-id/trace-id.component';
import { ConnectionEditor } from '../../panels/connection-panel/connection-editor';
import { BankConnectionsService } from '../bank-connections.service';
import { BankConnectionsView } from '../bank-connections.view';
import { BankSyncs } from '../bank-syncs.service';
import { ConnectionStatusComponent } from '../connection-status/connection-status.component';
import { SetupWizardComponent } from '../setup-wizard/setup-wizard.component';
import { INTERVAL_LABEL_KEYS } from '../sync-intervals';

const PAUSE_LABEL_KEYS: Record<BankConnectionPauseReason, TranslationKey> = {
  'tan-required': 'bankConnections.paused.tan',
  'consent-expired': 'bankConnections.paused.tan',
  'pin-rejected': 'bankConnections.paused.pin',
};

/**
 * The bank connections view's main panel: one card per connection. A click chooses it for the
 * panels around. While a connection is added, the wizard takes the place of the cards.
 */
@Component({
  selector: 'app-bank-connections-list',
  templateUrl: './bank-connections-list.component.html',
  styleUrl: './bank-connections-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConnectionStatusComponent, SetupWizardComponent, TraceIdComponent],
})
export class BankConnectionsListComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly bankConnections = inject(BankConnectionsService);
  protected readonly syncs = inject(BankSyncs);
  protected readonly view = inject(BankConnectionsView);
  protected readonly editor = inject(ConnectionEditor);
  protected readonly selection = inject(SelectionStore);
  protected readonly me = inject(MeService);
  private readonly finance = inject(FinanceStore);

  protected readonly pauseLabelKeys: Record<BankConnectionPauseReason, TranslationKey> =
    PAUSE_LABEL_KEYS;

  /** `null` until the accounts are known. */
  private readonly accountCounts = computed<ReadonlyMap<number, number> | null>(() => {
    if (this.finance.loading() || this.finance.error() !== null) return null;
    const counts: Map<number, number> = new Map<number, number>();
    for (const account of this.finance.accounts()) this.count(counts, account);
    return counts;
  });

  /** User ID, number of accounts, automatic sync. */
  protected metaOf(connection: BankConnection): string {
    const counts: ReadonlyMap<number, number> | null = this.accountCounts();
    const parts: string[] = [
      this.i18n.t('bankConnections.meta.login', { login: connection.login_name }),
    ];
    if (counts !== null) {
      const count: number = counts.get(connection.id) ?? 0;
      parts.push(
        count === 1
          ? this.i18n.t('bankConnections.meta.accountsOne')
          : this.i18n.t('bankConnections.meta.accountsMany', { count }),
      );
    }
    parts.push(
      this.i18n.t(
        connection.sync_interval === 'off'
          ? 'bankConnections.meta.noAutoSync'
          : INTERVAL_LABEL_KEYS[connection.sync_interval],
      ),
    );
    return parts.join(' · ');
  }

  private count(counts: Map<number, number>, account: AccountRow): void {
    const id: number | null = account.bank_connection_id;
    if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
}
