import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FinanceStore } from '../../core/finance/finance.store';
import { MeService } from '../../core/services/me.service';
import { TranslationService } from '../../core/services/translation.service';
import { PeriodPickerComponent } from '../../shared/components/period-picker/period-picker.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { DockingHostComponent } from '../../shared/docking/docking-host/docking-host.component';
import { provideDocking } from '../../shared/docking/docking.controller';
import { PanelsMenuComponent } from '../../shared/docking/panels-menu/panels-menu.component';
import { BankConnectionDialogs } from '../bank-connections/bank-connection-dialogs';
import { BankConnectionsService } from '../bank-connections/bank-connections.service';
import { ConnectionEditor } from '../panels/connection-panel/connection-editor';
import { PANEL_SCOPE } from '../panels/panel-scope';
import { accountScope } from './account-scope';
import { ACCOUNTS_LAYOUT } from './accounts.layout';

/**
 * The accounts view: the accounts by bank connection, with the chosen account, its connection, its
 * transactions and its history docked around them.
 */
@Component({
  selector: 'app-accounts',
  templateUrl: './accounts.component.html',
  styleUrl: './accounts.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    provideDocking(ACCOUNTS_LAYOUT),
    { provide: PANEL_SCOPE, useFactory: accountScope },
    BankConnectionDialogs,
    ConnectionEditor,
  ],
  imports: [DockingHostComponent, PanelsMenuComponent, PeriodPickerComponent, ViewToolbarComponent],
})
export class AccountsComponent {
  protected readonly i18n = inject(TranslationService);
  /** Demo mode has no bank connections, so nothing to add. */
  protected readonly isDemo = inject(MeService).isDemo;
  protected readonly isOwner = inject(MeService).isOwner;
  private readonly finance = inject(FinanceStore);
  private readonly bankConnections = inject(BankConnectionsService);
  private readonly dialogs = inject(BankConnectionDialogs);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    this.finance.refresh();
    this.bankConnections.reload();
  }

  protected addConnection(): void {
    this.dialogs
      .openWizard()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((id: number | undefined): void => {
        if (id === undefined) return;
        // The first sync started with the setup; follow it like "Sync now".
        this.bankConnections.watch(id);
        this.finance.reload();
        this.bankConnections.reload();
      });
  }
}
