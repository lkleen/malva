import type { Provider } from '@angular/core';
import { provideRouter } from '@angular/router';
import { DockingController, provideDocking } from '../../../shared/docking/docking.controller';
import { CategoryDialogs } from '../../categories/category-dialogs';
import { TransactionEditor } from '../../panels/transaction-panel/transaction-editor';
import { CategoryExportSource } from '../export/category-export-source';
import { TransactionsExport } from '../export/transactions-export';
import { TransactionMenu } from '../transaction-menu';
import { TRANSACTIONS_LAYOUT } from '../transactions.layout';
import { TransactionsStore } from '../transactions.store';

/** What the transactions view provides to its panels, for specs that render one of them alone. */
export function provideTransactionsView(): Provider[] {
  return [
    provideRouter([]) as unknown as Provider,
    provideDocking(TRANSACTIONS_LAYOUT),
    TransactionsStore,
    TransactionEditor,
    TransactionMenu,
    TransactionsExport,
    CategoryExportSource,
    CategoryDialogs,
  ];
}

/** Lets `showPanel` work without a rendered host: one panel at a time, as on a narrow screen. */
export function useNarrowView(docking: DockingController): void {
  docking.narrow.set(true);
}
