import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import { SelectionStore } from '../../../core/finance/selection.store';
import { TranslationService } from '../../../core/services/translation.service';
import { ConnectionEditor } from './connection-editor';
import { ConnectionFormComponent } from './connection-form.component';

/** The bank connection of the chosen account, or the one chosen itself. */
@Component({
  selector: 'app-connection-panel',
  templateUrl: './connection-panel.component.html',
  styleUrl: './connection-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConnectionFormComponent],
})
export class ConnectionPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly editor = inject(ConnectionEditor);
  private readonly selection = inject(SelectionStore);

  /** The chosen account has no connection, unlike when no account is chosen. */
  protected readonly notLinked = computed<boolean>(() => {
    const account: AccountRow | null = this.selection.account();
    return account !== null && account.bank_connection_id === null;
  });
}
