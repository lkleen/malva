import { makeSplittersFocusable, moveSplitter } from './docking-splitters';

const LABELS = { width: 'Change width', height: 'Change height' };

describe('docking splitters', () => {
  let host: HTMLElement;

  beforeEach(() => {
    host = document.createElement('div');
    host.innerHTML = `
      <div class="dv-split-view-container dv-horizontal">
        <div class="dv-sash-container"><div class="dv-sash" id="beside"></div></div>
        <div class="dv-split-view-container dv-vertical">
          <div class="dv-sash-container"><div class="dv-sash" id="stacked"></div></div>
        </div>
      </div>`;
    document.body.append(host);
  });

  afterEach(() => host.remove());

  function sash(id: string): HTMLElement {
    const found: HTMLElement | null = host.querySelector(`#${id}`);
    if (!found) throw new Error(`no splitter "${id}"`);
    return found;
  }

  /** Presses the key on the splitter; answers the distances dockview was told to move it. */
  function press(id: string, key: string): { moved: boolean; distances: number[] } {
    const distances: number[] = [];
    const listen = (event: PointerEvent): void =>
      void distances.push(id === 'beside' ? event.clientX : event.clientY);
    document.addEventListener('pointermove', listen);
    let moved = false;
    sash(id).addEventListener('keydown', (event) => (moved = moveSplitter(event)), { once: true });
    sash(id).dispatchEvent(new KeyboardEvent('keydown', { key }));
    document.removeEventListener('pointermove', listen);
    return { moved, distances };
  }

  it('describes them as separators', () => {
    makeSplittersFocusable(host, LABELS);
    expect(sash('beside').getAttribute('role')).toBe('separator');
    expect(sash('beside').getAttribute('aria-orientation')).toBe('vertical');
    expect(sash('beside').getAttribute('aria-label')).toBe('Change width');
    expect(sash('stacked').getAttribute('aria-orientation')).toBe('horizontal');
    expect(sash('stacked').getAttribute('aria-label')).toBe('Change height');
  });

  it('takes a splitter that cannot move out of the tab order', () => {
    sash('beside').classList.add('dv-disabled');
    makeSplittersFocusable(host, LABELS);
    expect(sash('beside').tabIndex).toBe(-1);
  });

  it('moves along its own direction only', () => {
    expect(press('beside', 'ArrowRight')).toEqual({ moved: true, distances: [20] });
    expect(press('beside', 'ArrowLeft')).toEqual({ moved: true, distances: [-20] });
    expect(press('beside', 'ArrowUp')).toEqual({ moved: false, distances: [] });
    expect(press('stacked', 'ArrowDown')).toEqual({ moved: true, distances: [20] });
    expect(press('stacked', 'Enter')).toEqual({ moved: false, distances: [] });
  });

  it('ignores keys pressed elsewhere', () => {
    let moved = true;
    host.addEventListener('keydown', (event) => (moved = moveSplitter(event)), { once: true });
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(moved).toBe(false);
  });
});
