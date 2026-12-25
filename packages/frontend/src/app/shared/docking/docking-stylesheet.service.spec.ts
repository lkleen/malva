import { TestBed } from '@angular/core/testing';
import { DockingStylesheet } from './docking-stylesheet.service';

describe('DockingStylesheet', () => {
  let service: DockingStylesheet;

  beforeEach(() => {
    service = TestBed.inject(DockingStylesheet);
    // The test DOM would request the file.
    vi.spyOn(document.head, 'prepend').mockImplementation((...nodes: (Node | string)[]) => {
      links.push(...(nodes as HTMLLinkElement[]));
    });
  });

  afterEach(() => {
    links.length = 0;
    vi.restoreAllMocks();
  });

  const links: HTMLLinkElement[] = [];

  function answer(link: HTMLLinkElement, rules: number | null): void {
    const sheet = rules === null ? null : { cssRules: { length: rules } };
    Object.defineProperty(link, 'sheet', { value: sheet });
    link.dispatchEvent(new Event('load'));
  }

  it('loads the file once for all views', async () => {
    const first: Promise<void> = service.load();
    const second: Promise<void> = service.load();
    expect(links.length).toBe(1);
    expect(new URL(links[0].href).pathname).toBe('/dockview.css');
    answer(links[0], 3);
    await expect(Promise.all([first, second])).resolves.toBeDefined();
  });

  it.each([null, 0])('takes an answer without rules (%s) for a missing file', async (rules) => {
    const loading: Promise<void> = service.load();
    answer(links[0], rules);
    await expect(loading).rejects.toThrowError(/dockview\.css/);
  });

  it('tries again after a failure', async () => {
    const failed: Promise<void> = service.load();
    links[0].dispatchEvent(new Event('error'));
    await expect(failed).rejects.toThrowError();

    const again: Promise<void> = service.load();
    expect(links.length).toBe(2);
    answer(links[1], 3);
    await expect(again).resolves.toBeUndefined();
  });
});
