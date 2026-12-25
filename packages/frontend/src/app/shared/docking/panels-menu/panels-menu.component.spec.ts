import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { DockingController, provideDocking } from '../docking.controller';
import { LAYOUT } from '../testing/docking-layout-fixture';
import { PanelsMenuComponent } from './panels-menu.component';

describe('PanelsMenuComponent', () => {
  let fixture: ComponentFixture<PanelsMenuComponent>;
  let docking: DockingController;

  beforeEach(() => {
    installMutationObserverMock();
    TestBed.configureTestingModule({
      imports: [PanelsMenuComponent],
      providers: [provideRouter([]), provideDocking(LAYOUT)],
    });
    docking = TestBed.inject(DockingController);
    fixture = TestBed.createComponent(PanelsMenuComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  function trigger(): HTMLButtonElement {
    return (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;
  }

  function open(): HTMLElement[] {
    fixture.detectChanges();
    trigger().click();
    fixture.detectChanges();
    return Array.from(document.querySelectorAll<HTMLElement>('.docking-menu__item'));
  }

  it('waits for the host', () => {
    expect(trigger().disabled).toBe(true);
  });

  it('opens a panel and shows which one is open', () => {
    docking.narrow.set(true);
    open()
      .find((item: HTMLElement) => item.textContent?.trim() === 'Accounts')
      ?.click();
    expect(docking.narrowPanel()?.id).toBe('accounts');
    expect(open().map((item: HTMLElement) => item.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
    ]);
  });

  it('offers the reset only where there is a layout', () => {
    docking.narrow.set(false);
    const reset = vi.spyOn(docking, 'reset').mockImplementation(() => undefined);
    open()
      .find((item: HTMLElement) => item.textContent?.trim() === 'Reset layout')
      ?.click();
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
