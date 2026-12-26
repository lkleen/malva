import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import { FinanceStore } from '../../../core/finance/finance.store';
import { SelectionStore } from '../../../core/finance/selection.store';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';

/**
 * The accounts with their balances; each leads to its details in the accounts view. Nothing to tick,
 * because the overview is always about all accounts.
 */
@Component({
  selector: 'app-balances-panel',
  templateUrl: './balances-panel.component.html',
  styleUrl: './balances-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, RouterLink],
})
export class BalancesPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly finance = inject(FinanceStore);
  private readonly selection = inject(SelectionStore);

  protected readonly accountLabel: typeof accountLabel = accountLabel;

  protected select(account: AccountRow): void {
    this.selection.accountId.set(account.id);
    this.selection.connectionId.set(account.bank_connection_id);
  }
}
