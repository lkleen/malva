import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import type { TransactionRow } from '@malva/shared/contracts/transactions';
import { LocaleService } from '../../../core/services/locale.service';
import { MeService } from '../../../core/services/me.service';
import { TranslationService } from '../../../core/services/translation.service';

/** Below a transactions table while rows are ticked: how many, their sum, and what to do with them. */
@Component({
  selector: 'app-transactions-selection-bar',
  templateUrl: './transactions-selection-bar.component.html',
  styleUrl: './transactions-selection-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe],
})
export class TransactionsSelectionBarComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly locale = inject(LocaleService).locale;
  protected readonly canEdit = inject(MeService).canEdit;

  readonly rows = input.required<readonly TransactionRow[]>();
  readonly assign = output<void>();
  readonly cleared = output<void>();

  protected readonly sum = computed<number>(() =>
    this.rows().reduce((sum: number, row: TransactionRow): number => sum + row.amount, 0),
  );
}
