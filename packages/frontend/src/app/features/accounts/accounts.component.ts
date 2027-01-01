import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FinanceStore } from '../../core/finance/finance.store';
import { PeriodPickerComponent } from '../../shared/components/period-picker/period-picker.component';
import { ViewToolbarComponent } from '../../shared/components/view-toolbar/view-toolbar.component';
import { DockingHostComponent } from '../../shared/docking/docking-host/docking-host.component';
import { provideDocking } from '../../shared/docking/docking.controller';
import { PanelsMenuComponent } from '../../shared/docking/panels-menu/panels-menu.component';
import { BankConnectionsService } from '../bank-connections/bank-connections.service';
import { PANEL_SCOPE } from '../panels/panel-scope';
import { accountScope } from './account-scope';
import { ACCOUNTS_LAYOUT } from './accounts.layout';

/**
 * The accounts view: the accounts by bank connection, with the chosen account, its transactions
 * and its history docked around them.
 */
@Component({
  selector: 'app-accounts',
  templateUrl: './accounts.component.html',
  styleUrl: './accounts.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideDocking(ACCOUNTS_LAYOUT), { provide: PANEL_SCOPE, useFactory: accountScope }],
  imports: [DockingHostComponent, PanelsMenuComponent, PeriodPickerComponent, ViewToolbarComponent],
})
export class AccountsComponent {
  constructor() {
    inject(FinanceStore).refresh();
    inject(BankConnectionsService).reload();
  }
}
