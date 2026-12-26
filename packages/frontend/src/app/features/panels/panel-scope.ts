import { InjectionToken, type Signal, inject, signal } from '@angular/core';
import { FilterStore } from '../../core/finance/filter.store';

/**
 * Which transactions the history and the list of transactions show, besides the period. A view that
 * has no account and category filters of its own says here what its panels are about.
 */
export interface PanelScope {
  readonly excludedAccountIds: Signal<ReadonlySet<number>>;
  readonly category: Signal<number | 'none' | null>;
  /** What the panels are narrowed down to, when the view does not say so elsewhere. */
  readonly label: Signal<string | null>;
}

/** The shared filters, unless the view provides something else. */
export const PANEL_SCOPE = new InjectionToken<PanelScope>('scope of the panels', {
  providedIn: 'root',
  factory: (): PanelScope => {
    const filter: FilterStore = inject(FilterStore);
    return {
      excludedAccountIds: filter.excludedAccountIds,
      category: filter.category,
      label: signal<string | null>(null),
    };
  },
});
