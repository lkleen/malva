import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { DestroyRef, Injectable, type Signal, computed, inject, signal } from '@angular/core';
import type { TableViewId } from '@malva/shared/contracts/user-settings';
import {
  APP_DIALOG_BACKDROP_CLASS,
  APP_DIALOG_PANEL_CLASS,
  APP_DIALOG_PANEL_WIDE_CLASS,
} from '../../../shared/dialog/dialog-classes';
import { FilterStore } from '../../../core/finance/filter.store';
import { TransactionsStore } from '../transactions.store';
import {
  EXPORT_DIALOG_TITLE_ID,
  ExportDialogComponent,
  type ExportDialogData,
} from './export-dialog/export-dialog.component';
import { clampDepth } from './export-depth';
import { CategoryExportSource } from './category-export-source';
import type { ExportOptions, ExportScope } from './export.model';
import type { ExportSource } from './export-source';

/** The options a view starts with: a PDF of every category level, portrait unless it is the list. */
function defaultOptions(source: ExportSource): ExportOptions {
  const maxDepth: number | null = source.maxDepth?.() ?? null;
  return {
    format: 'pdf',
    depth: maxDepth === null ? 'all' : clampDepth(maxDepth, maxDepth),
    taxSections: null,
    page: {
      format: 'a4',
      orientation: source.view === 'transactions-list' ? 'landscape' : 'portrait',
      fit: 'shrink',
    },
  };
}

/**
 * Opens the export dialog, which offers the table's list and the report by category. The list comes
 * from the table, which registers itself while it is shown. Provided by the view; remembers the last
 * content and the options of each for as long as the view lives.
 */
@Injectable()
export class TransactionsExport {
  private readonly dialog = inject(Dialog);
  private readonly store = inject(TransactionsStore);
  private readonly filter = inject(FilterStore);
  private readonly byCategory = inject(CategoryExportSource);
  private readonly remembered = new Map<TableViewId, ExportOptions>();
  private lastView: TableViewId | null = null;
  private readonly list = signal<ExportSource | null>(null);
  private ref: DialogRef<void> | null = null;

  /** The table is there, so there is something to export. */
  readonly ready: Signal<boolean> = computed((): boolean => this.list() !== null);

  /** What every export covers: the filters, as set in the toolbar and the panels. */
  readonly scope: Signal<ExportScope> = computed((): ExportScope => {
    const search: string = this.filter.search().trim();
    const category: string | null = this.store.categoryText();
    return {
      period: this.filter.periodText(),
      accounts: this.store.accountsText(),
      search: search === '' ? null : search,
      ...(category === null ? {} : { category }),
    };
  });

  constructor() {
    inject(DestroyRef).onDestroy((): void => this.ref?.close());
  }

  /** Returns the unregister function, which also closes an open dialog. */
  register(list: ExportSource): () => void {
    if (this.list() !== null) throw new Error(`export source "${list.view}" is still registered`);
    this.list.set(list);
    return (): void => {
      if (this.list() !== list) return;
      this.list.set(null);
      this.ref?.close();
    };
  }

  open(): void {
    const list: ExportSource | null = this.list();
    if (list === null) throw new Error('no export source is registered');
    this.byCategory.prepare();
    this.ref?.close();
    const sources: readonly ExportSource[] = [list, this.byCategory];
    const data: ExportDialogData = {
      sources,
      initial: sources.find((source: ExportSource) => source.view === this.lastView) ?? list,
      scope: this.scope,
      range: this.filter.range,
      optionsFor: (source: ExportSource): ExportOptions => {
        const options: ExportOptions = this.remembered.get(source.view) ?? defaultOptions(source);
        return { ...options, depth: clampDepth(options.depth, source.maxDepth?.() ?? null) };
      },
      remember: (source: ExportSource, options: ExportOptions): void => {
        this.lastView = source.view;
        this.remembered.set(source.view, options);
      },
    };
    const ref: DialogRef<void> = this.dialog.open<void, ExportDialogData>(ExportDialogComponent, {
      data,
      ariaLabelledBy: EXPORT_DIALOG_TITLE_ID,
      panelClass: [APP_DIALOG_PANEL_CLASS, APP_DIALOG_PANEL_WIDE_CLASS],
      backdropClass: APP_DIALOG_BACKDROP_CLASS,
      autoFocus: 'first-tabbable',
    });
    this.ref = ref;
    ref.closed.subscribe((): void => {
      if (this.ref === ref) this.ref = null;
    });
  }
}
