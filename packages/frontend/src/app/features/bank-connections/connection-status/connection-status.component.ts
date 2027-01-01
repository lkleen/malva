import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { BankConnection } from '@malva/shared/contracts/bank-connections';
import type { TranslationKey } from '../../../core/models/translation.model';
import { TranslationService } from '../../../core/services/translation.service';
import { type ConnectionStatus, isUrgent } from '../bank-status';
import { BankSyncs } from '../bank-syncs.service';

const LABEL_KEYS: Readonly<Record<ConnectionStatus, TranslationKey>> = {
  tan: 'bankConnections.status.tan',
  pin: 'bankConnections.status.pin',
  rejected: 'bankConnections.status.rejected',
  syncing: 'bankConnections.status.syncing',
  failed: 'bankConnections.status.failed',
  never: 'bankConnections.status.never',
  outdated: 'bankConnections.status.outdated',
  ok: 'bankConnections.status.ok',
};

/** How a bank connection is doing, as a chip next to its name. */
@Component({
  selector: 'app-connection-status',
  template: `{{ i18n.t(labelKey()) }}`,
  styleUrl: './connection-status.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'connection-status',
    '[class.connection-status--ok]': "status() === 'ok'",
    '[class.connection-status--syncing]': "status() === 'syncing'",
    '[class.connection-status--urgent]': 'urgent()',
  },
})
export class ConnectionStatusComponent {
  protected readonly i18n = inject(TranslationService);
  private readonly syncs = inject(BankSyncs);

  readonly connection = input.required<BankConnection>();

  protected readonly status = computed<ConnectionStatus>(() =>
    this.syncs.statusOf(this.connection()),
  );
  protected readonly urgent = computed<boolean>(() => isUrgent(this.status()));
  protected readonly labelKey = computed<TranslationKey>(() => LABEL_KEYS[this.status()]);
}
