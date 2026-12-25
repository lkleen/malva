/** How far one key press moves a splitter. */
const STEP_PX = 20;

const STEPS: Readonly<Record<string, { readonly vertical: boolean; readonly direction: number }>> =
  {
    ArrowLeft: { vertical: false, direction: -1 },
    ArrowRight: { vertical: false, direction: 1 },
    ArrowUp: { vertical: true, direction: -1 },
    ArrowDown: { vertical: true, direction: 1 },
  };

export interface SplitterLabels {
  readonly width: string;
  readonly height: string;
}

/** A splitter between groups beside each other changes their width, else their height. */
function changesHeight(sash: HTMLElement): boolean {
  return sash.closest('.dv-split-view-container')?.classList.contains('dv-vertical') === true;
}

/**
 * dockview's splitters can only be dragged. Makes them focusable separators, which
 * {@link moveSplitter} moves with the arrow keys. To be repeated after every change of the
 * arrangement, because dockview creates its splitters anew.
 */
export function makeSplittersFocusable(host: HTMLElement, labels: SplitterLabels): void {
  for (const sash of Array.from(host.querySelectorAll<HTMLElement>('.dv-sash'))) {
    const container: Element | null = sash.closest('.dv-split-view-container');
    if (container === null) throw new Error('splitter outside of a split view');
    const vertical: boolean = changesHeight(sash);
    // Between two groups of which one is hidden there is nothing to move.
    const usable: boolean = !sash.classList.contains('dv-disabled') && sash.offsetParent !== null;
    const position: number = vertical ? sash.offsetTop : sash.offsetLeft;
    const length: number = vertical ? container.clientHeight : container.clientWidth;
    sash.tabIndex = usable ? 0 : -1;
    sash.setAttribute('role', 'separator');
    sash.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
    sash.setAttribute('aria-label', vertical ? labels.height : labels.width);
    sash.setAttribute(
      'aria-valuenow',
      String(length === 0 ? 0 : Math.round((position / length) * 100)),
    );
  }
}

/**
 * Moves the focused splitter by an arrow key; `false` when the event is not meant for one. It goes
 * through the pointer events a drag consists of, because dockview has no other way to move a
 * splitter with all its rules (minimum sizes, who gives way).
 */
export function moveSplitter(event: KeyboardEvent): boolean {
  const target: EventTarget | null = event.target;
  if (!(target instanceof HTMLElement) || !target.classList.contains('dv-sash')) return false;
  const step = STEPS[event.key];
  if (step === undefined || step.vertical !== changesHeight(target)) return false;
  const distance: number = step.direction * STEP_PX;
  const document: Document = target.ownerDocument;
  target.dispatchEvent(new PointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
  document.dispatchEvent(new PointerEvent('pointermove', { clientX: distance, clientY: distance }));
  document.dispatchEvent(new PointerEvent('pointerup', { clientX: distance, clientY: distance }));
  return true;
}
