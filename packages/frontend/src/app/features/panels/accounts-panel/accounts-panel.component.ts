import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { AccountRow } from '@malva/shared/contracts/accounts';
import { FilterStore } from '../../../core/finance/filter.store';
import { FinanceStore } from '../../../core/finance/finance.store';
import { LocaleService } from '../../../core/services/locale.service';
import { TranslationService } from '../../../core/services/translation.service';
import { accountLabel } from '../../../core/utils/account-label';
import {
  totalBalancesByCurrency,
  type CurrencyBalance,
} from '../../overview/overview-aggregations';

interface AccountItem {
  readonly id: number;
  readonly label: string;
  /** IBAN, else the account number: tells accounts with the same name apart. */
  readonly number: string;
  readonly balance: number | null;
  readonly currency: string;
  readonly shown: boolean;
}

/**
 * The accounts with their balances, each with a checkbox: only transactions of ticked accounts are
 * shown. The filter holds the *excluded* ids, so accounts that load late are shown, too.
 */
@Component({
  selector: 'app-accounts-panel',
  templateUrl: './accounts-panel.component.html',
  styleUrl: './accounts-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe],
})
export class AccountsPanelComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  private readonly finance = inject(FinanceStore);
  private readonly filter = inject(FilterStore);

  protected readonly items = computed<readonly AccountItem[]>(() => {
    const excluded: ReadonlySet<number> = this.filter.excludedAccountIds();
    return this.finance.accounts().map((account: AccountRow): AccountItem => ({
      id: account.id,
      label: accountLabel(account),
      number: account.iban ?? account.account_number,
      balance: account.balance,
      currency: account.currency,
      shown: !excluded.has(account.id),
    }));
  });

  protected readonly allShown = computed<boolean>(() =>
    this.items().every((item: AccountItem): boolean => item.shown),
  );
  protected readonly someShown = computed<boolean>(
    () => !this.allShown() && this.items().some((item: AccountItem): boolean => item.shown),
  );

  /** Of the ticked accounts, per currency. */
  protected readonly totals = computed<readonly CurrencyBalance[]>(() => {
    const excluded: ReadonlySet<number> = this.filter.excludedAccountIds();
    return totalBalancesByCurrency(
      this.finance.accounts().filter((account: AccountRow): boolean => !excluded.has(account.id)),
    );
  });

  protected toggle(id: number): void {
    const next = new Set<number>(this.filter.excludedAccountIds());
    if (!next.delete(id)) next.add(id);
    this.filter.excludedAccountIds.set(next);
  }

  /** Shows all accounts, or none when all are shown already. */
  protected toggleAll(): void {
    this.filter.excludedAccountIds.set(
      new Set<number>(
        this.allShown() ? this.items().map((item: AccountItem): number => item.id) : [],
      ),
    );
  }
}
