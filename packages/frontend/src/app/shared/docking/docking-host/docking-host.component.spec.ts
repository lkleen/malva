import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LoggerService } from '../../../core/services/logger.service';
import { DockingController, provideDocking } from '../docking.controller';
import { DockingStylesheet } from '../docking-stylesheet.service';
import { LAYOUT } from '../testing/docking-layout-fixture';
import { DOCKING_MIN_WIDTH, DockingHostComponent } from './docking-host.component';

/** dockview itself needs a real layout engine; these specs are about everything around it. */
describe('DockingHostComponent', () => {
  let fixture: ComponentFixture<DockingHostComponent>;
  let docking: DockingController;
  let host: HTMLElement;

  async function create(options: { width: number; styles: Promise<void> }): Promise<void> {
    TestBed.configureTestingModule({
      imports: [DockingHostComponent],
      providers: [
        provideRouter([]),
        provideDocking(LAYOUT),
        { provide: DockingStylesheet, useValue: { load: () => options.styles } },
      ],
    });
    fixture = TestBed.createComponent(DockingHostComponent);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    Object.defineProperty(host, 'clientWidth', { value: options.width });
    docking = TestBed.inject(DockingController);
    await settle();
  }

  afterEach(() => fixture.destroy());

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const never = (): Promise<void> => new Promise<void>(() => undefined);

  it('docks from its minimum width on, once the styles are there', async () => {
    await create({ width: DOCKING_MIN_WIDTH, styles: never() });
    expect(docking.narrow()).toBe(false);
    expect(host.querySelector('dv-dockview')).toBeNull();
    expect(host.querySelector('app-main-stub')).toBeNull();
  });

  it('shows only the main panel below that width', async () => {
    await create({ width: DOCKING_MIN_WIDTH - 1, styles: Promise.resolve() });
    expect(docking.narrow()).toBe(true);
    expect(host.querySelector('dv-dockview')).toBeNull();
    expect(host.querySelector('app-main-stub')).not.toBeNull();
    expect(host.querySelector('app-side-stub')).toBeNull();
  });

  it('shows a side panel over the main one and leads back, with the focus', async () => {
    await create({ width: 500, styles: Promise.resolve() });
    const main: Element | null = host.querySelector('app-main-stub');

    docking.showPanel('accounts');
    await settle();
    expect(host.querySelector('h2')?.textContent).toBe('Accounts');
    expect(host.querySelector('app-side-stub')).not.toBeNull();
    expect(host.querySelector<HTMLElement>('.docking-host__narrow-main')?.hidden).toBe(true);
    const back: HTMLButtonElement | null = host.querySelector('button');
    expect(back?.textContent?.trim()).toBe('Back to Transactions');
    expect(document.activeElement).toBe(back);

    back?.click();
    await settle();
    expect(host.querySelector('app-side-stub')).toBeNull();
    // The same instance: the main panel keeps its state meanwhile.
    expect(host.querySelector('app-main-stub')).toBe(main);
    expect(document.activeElement?.className).toBe('docking-host__narrow-main');
  });

  it('stays usable one panel at a time when the styles cannot be loaded', async () => {
    const logged = vi
      .spyOn(LoggerService.prototype, 'unexpected')
      .mockImplementation(() => undefined);
    await create({ width: 1400, styles: Promise.reject(new Error('missing')) });
    await settle();
    expect(docking.narrow()).toBe(true);
    expect(host.querySelector('app-main-stub')).not.toBeNull();
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
