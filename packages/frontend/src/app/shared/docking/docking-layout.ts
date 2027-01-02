import { InjectionToken, type Type } from '@angular/core';
import type { TranslationKey } from '../../core/models/translation.model';
import type { DockedViewKey } from './docked-views';

/** Where a side panel can be docked by command. */
export type DockSide = 'left' | 'right' | 'bottom';

/** Every side of the main panel; dragging can also dock a panel at the top. */
export type GridSide = DockSide | 'top';

export const GRID_SIDES: readonly GridSide[] = ['left', 'right', 'top', 'bottom'];

/** A side panel of a docked view. */
export interface DockingPanel {
  /**
   * Stable and lowercase. Ids are stored in saved layouts, so renaming one makes the layouts that
   * contain it unusable.
   */
  readonly id: string;
  readonly titleKey: TranslationKey;
  readonly component: Type<unknown>;
  /** Where the panel is docked by default and when it is opened again. */
  readonly side: DockSide;
  /** Default width (left, right) or height (bottom) in pixels. */
  readonly size: number;
  /** Its share of the side when several panels are stacked there; 1 unless given. */
  readonly share?: number;
  /** Open as a tab next to this panel instead of beside it. */
  readonly tabWith?: string;
}

/** A docked view: its fixed main panel and the side panels around it. */
export interface DockingLayout {
  /** Names the saved layout; unique per view. */
  readonly storageKey: DockedViewKey;
  /** Always present, never closed or moved. */
  readonly main: Pick<DockingPanel, 'id' | 'titleKey' | 'component'>;
  /** In the order in which they are docked by default. */
  readonly panels: readonly DockingPanel[];
  /**
   * The bottom takes the full width of the layout, and left and right end above it. Otherwise left
   * and right take the full height, and the bottom only the main panel's width.
   */
  readonly fullWidthBottom?: boolean;
}

export const DOCKING_LAYOUT = new InjectionToken<DockingLayout>('docking layout of the view');

/** The side panel with this id; throws for the main panel and for unknown ids. */
export function sidePanelOf(layout: DockingLayout, id: string): DockingPanel {
  const panel: DockingPanel | undefined = layout.panels.find(
    (candidate: DockingPanel): boolean => candidate.id === id,
  );
  if (!panel) throw new Error(`"${id}" is not a side panel of the view "${layout.storageKey}"`);
  return panel;
}
