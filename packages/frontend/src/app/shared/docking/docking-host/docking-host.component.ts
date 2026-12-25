import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  type Type,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  type DockviewApi,
  DockviewAngularModule,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewPanel,
} from 'dockview-angular';
import type { TranslationKey } from '../../../core/models/translation.model';
import { LoggerService } from '../../../core/services/logger.service';
import { TranslationService } from '../../../core/services/translation.service';
import type { DockingPanel, GridSide } from '../docking-layout';
import { dockingMessages } from '../docking-messages';
import { makeSplittersFocusable, moveSplitter } from '../docking-splitters';
import { DockingStylesheet } from '../docking-stylesheet.service';
import { DockingController, type SideState } from '../docking.controller';
import { PanelActionsComponent } from '../panel-actions/panel-actions.component';

/** Width of the host in a window of 1024 px; with less, panels leave the main one too little. */
export const DOCKING_MIN_WIDTH = 940;

/** `ready` can come before the browser has laid the host out; a hidden view never is. */
const MAX_LAYOUT_FRAMES = 30;

const THEME: DockviewTheme = { name: 'malva', className: 'dockview-theme-malva', gap: 6 };

const SIDE_KEYS: Readonly<Record<GridSide, { collapse: TranslationKey; expand: TranslationKey }>> =
  {
    left: { collapse: 'docking.collapse.left', expand: 'docking.expand.left' },
    right: { collapse: 'docking.collapse.right', expand: 'docking.expand.right' },
    top: { collapse: 'docking.collapse.top', expand: 'docking.expand.top' },
    bottom: { collapse: 'docking.collapse.bottom', expand: 'docking.expand.bottom' },
  };

/** The button at an edge of the main panel that hides or shows the panels beyond it. */
interface EdgeHandle extends SideState {
  readonly label: string;
  /** Where on the edge its centre is, in pixels within the host. */
  readonly left: number;
  readonly top: number;
}

/**
 * Shows the panels of a view's `DockingController`: docked around the main panel, or on a narrow
 * screen one at a time. Fills its container, which must have a height.
 */
@Component({
  selector: 'app-docking-host',
  templateUrl: './docking-host.component.html',
  styleUrl: './docking-host.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DockviewAngularModule, NgComponentOutlet],
  host: { '(keydown)': 'onKeydown($event)' },
})
export class DockingHostComponent {
  protected readonly i18n = inject(TranslationService);
  protected readonly docking = inject(DockingController);
  private readonly logger = inject(LoggerService);
  private readonly injector = inject(Injector);
  private readonly stylesheet = inject(DockingStylesheet);
  private readonly element: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly theme: DockviewTheme = THEME;
  protected readonly headerActions: Type<unknown> = PanelActionsComponent;
  protected readonly components: Record<string, Type<unknown>> = Object.fromEntries(
    [this.docking.layout.main, ...this.docking.layout.panels].map(
      (panel: Pick<DockingPanel, 'id' | 'component'>): [string, Type<unknown>] => [
        panel.id,
        panel.component,
      ],
    ),
  );

  protected readonly styled = signal<boolean>(false);
  /** The styles could not be loaded: the view still works, one panel at a time. */
  private readonly unstyled = signal<boolean>(false);
  private readonly tooNarrow = signal<boolean | null>(null);
  protected readonly docked = computed<boolean>(() => this.docking.narrow() === false);

  private readonly api = signal<DockviewApi | null>(null);
  protected readonly handles = signal<readonly EdgeHandle[]>([]);
  private readonly backButton = viewChild<ElementRef<HTMLButtonElement>>('back');
  private readonly narrowMain = viewChild<ElementRef<HTMLElement>>('main');
  private pendingFrame = 0;

  constructor() {
    const destroyRef: DestroyRef = inject(DestroyRef);
    this.stylesheet.load().then(
      (): void => this.styled.set(true),
      (cause: unknown): void => {
        this.logger.unexpected('Docking is not available', cause);
        this.unstyled.set(true);
      },
    );

    afterNextRender((): void => {
      this.measure();
      const observer = new ResizeObserver((): void => {
        this.measure();
        if (this.api() !== null) this.arrangeControls(this.docking.sides());
      });
      observer.observe(this.element);
      destroyRef.onDestroy((): void => observer.disconnect());
    });

    effect((): void => {
      const tooNarrow: boolean | null = this.tooNarrow();
      const narrow: boolean | null =
        tooNarrow === null ? null : tooNarrow || this.unstyled() ? true : false;
      untracked((): void => this.switchTo(narrow));
    });

    // The controls lie on top of dockview, so they follow every change of its layout.
    effect((): void => {
      this.docking.revision();
      const sides: readonly SideState[] = this.docking.sides();
      this.i18n.t('docking.panels'); // Their labels are written to the DOM: again in a new language.
      if (this.api() !== null) untracked((): void => this.arrangeControls(sides));
    });

    // Opening a panel on a narrow screen replaces what had the focus.
    effect((): void => this.backButton()?.nativeElement.focus());

    destroyRef.onDestroy((): void => this.release());
  }

  protected onReady(event: DockviewReadyEvent): void {
    const { api } = event;
    api.updateOptions({
      floatingGroupDragHandle: 'tabbar',
      messages: dockingMessages(this.i18n),
    });
    const start = (frame: number): void => {
      const real: boolean =
        Math.abs(api.width - this.element.clientWidth) <= 1 &&
        Math.abs(api.height - this.element.clientHeight) <= 1;
      if (!real && frame < MAX_LAYOUT_FRAMES) {
        this.pendingFrame = requestAnimationFrame((): void => start(frame + 1));
        return;
      }
      this.docking.attach(api);
      this.api.set(api);
    };
    start(0);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (moveSplitter(event)) event.preventDefault();
  }

  protected backToMain(panelId: string): void {
    this.docking.closePanel(panelId);
    // Once the main panel is shown again; the button that had the focus is gone.
    afterNextRender((): void => this.narrowMain()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }

  private measure(): void {
    this.tooNarrow.set(this.element.clientWidth < DOCKING_MIN_WIDTH);
  }

  private switchTo(narrow: boolean | null): void {
    // Before Angular removes dockview, so that a change just made is still saved.
    if (narrow !== false) this.release();
    this.docking.narrowPanel.set(null);
    this.docking.narrow.set(narrow);
  }

  private release(): void {
    cancelAnimationFrame(this.pendingFrame);
    if (this.api() === null) return;
    this.api.set(null);
    this.handles.set([]);
    this.docking.detach();
  }

  private arrangeControls(sides: readonly SideState[]): void {
    makeSplittersFocusable(this.element, {
      width: this.i18n.t('docking.resizeWidth'),
      height: this.i18n.t('docking.resizeHeight'),
    });
    const main: IDockviewPanel | undefined = this.api()?.getPanel(this.docking.layout.main.id);
    if (main === undefined || this.docking.maximized() !== null) {
      this.handles.set([]);
      return;
    }
    main.view.content.element.classList.add('docking-main');
    const host: DOMRect = this.element.getBoundingClientRect();
    const box: DOMRect = main.group.element.getBoundingClientRect();
    const middle = {
      left: box.left - host.left + box.width / 2,
      top: box.top - host.top + box.height / 2,
    };
    const edges: Readonly<Record<GridSide, { readonly left: number; readonly top: number }>> = {
      left: { left: box.left - host.left, top: middle.top },
      right: { left: box.right - host.left, top: middle.top },
      top: { left: middle.left, top: box.top - host.top },
      bottom: { left: middle.left, top: box.bottom - host.top },
    };
    this.handles.set(
      sides.map((state: SideState): EdgeHandle => ({
        ...state,
        ...edges[state.side],
        label: this.i18n.t(SIDE_KEYS[state.side][state.collapsed ? 'expand' : 'collapse']),
      })),
    );
  }
}
