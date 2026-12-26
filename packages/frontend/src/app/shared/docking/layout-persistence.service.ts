import { Injectable, InjectionToken, inject } from '@angular/core';
import type { DockviewApi, DockviewIDisposable } from 'dockview-angular';
import { LoggerService } from '../../core/services/logger.service';
import { restoreSizes } from './docking-arrangement';
import { type GroupSize, isUsableLayout, savedSizes } from './docking-grid';
import type { DockedView } from './docked-views';
import type { DockingLayout } from './docking-layout';

/** What the saved layout of a view is found by. */
type LayoutSlot = Pick<DockedView, 'storageKey'>;

/** Where layouts are saved: in this browser, because an arrangement fits a screen, not a person. */
export const LAYOUT_STORAGE = new InjectionToken<Storage>('layout storage', {
  providedIn: 'root',
  factory: (): Storage => window.localStorage,
});

/** A drag reports changes continuously. */
export const SAVE_DELAY_MS = 300;

/**
 * Saves and restores the arrangement of each docked view. It holds panel ids and sizes, never
 * account or transaction data.
 */
@Injectable({ providedIn: 'root' })
export class LayoutPersistenceService {
  private readonly storage: Storage = inject(LAYOUT_STORAGE);
  private readonly logger: LoggerService = inject(LoggerService);

  /**
   * Shows the saved layout on an empty dockview. `false` when there is none, or when it cannot be
   * used any more: it is then dropped, because a broken arrangement must not lock the user out of
   * the view, and the default is known to work.
   */
  restore(api: DockviewApi, layout: DockingLayout): boolean {
    const stored: string | null = this.storage.getItem(this.keyOf(layout));
    if (stored === null) return false;
    try {
      const saved: unknown = JSON.parse(stored);
      if (!isUsableLayout(saved, layout)) throw new Error('not a layout of this view');
      api.fromJSON(saved);
      // dockview forgets the gaps between the groups here: every time, the sides would lose a bit.
      const now: GroupSize = { width: api.width, height: api.height };
      restoreSizes(api, layout, savedSizes({ saved, mainPanel: layout.main.id, now }));
      return true;
    } catch (cause: unknown) {
      this.logger.warn('Dropped a saved layout that cannot be used', {
        view: layout.storageKey,
        reason: cause instanceof Error ? cause.message : String(cause),
      });
      api.clear();
      this.reset(layout);
      return false;
    }
  }

  /**
   * Saves every change while `mayStore` allows it. The returned function stops and stores a change
   * that is still waiting. The layout is read when the change is reported, not when it is stored:
   * by then the view may be closing and dockview already gone.
   */
  watch(api: DockviewApi, layout: DockingLayout, mayStore: () => boolean): () => void {
    // dockview reports late: the first report can still be about the arrangement watched from.
    let known: string = JSON.stringify(api.toJSON());
    let waiting: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined = undefined;
    const store = (): void => {
      clearTimeout(timer);
      if (waiting !== null) this.store(layout, waiting);
      waiting = null;
    };
    const changes: DockviewIDisposable = api.onDidLayoutChange((): void => {
      if (!mayStore()) return;
      const current: string = JSON.stringify(api.toJSON());
      if (current === known) return;
      known = current;
      waiting = current;
      clearTimeout(timer);
      timer = setTimeout(store, SAVE_DELAY_MS);
    });
    return (): void => {
      changes.dispose();
      store();
    };
  }

  /** Whether the user has arranged the view in this browser. */
  isSaved(view: LayoutSlot): boolean {
    return this.storage.getItem(this.keyOf(view)) !== null;
  }

  /** Forgets the saved layout. */
  reset(view: LayoutSlot): void {
    this.storage.removeItem(this.keyOf(view));
  }

  private store(layout: DockingLayout, value: string): void {
    try {
      this.storage.setItem(this.keyOf(layout), value);
    } catch (cause: unknown) {
      // Storage full or blocked: the arrangement stays as it is, it is just not remembered.
      this.logger.warn('Could not save the layout', {
        view: layout.storageKey,
        reason: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }

  private keyOf(view: LayoutSlot): string {
    return `malva.layout.${view.storageKey}`;
  }
}
