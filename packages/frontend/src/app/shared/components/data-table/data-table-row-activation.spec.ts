import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { installMutationObserverMock } from '../../../core/utils/testing/mutation-observer-mock';
import { DataTableComponent } from './data-table.component';
import type { DataTableColDef, DataTableOptions } from './data-table.model';

interface Item {
  readonly id: number;
  readonly name: string;
}

@Component({
  imports: [DataTableComponent],
  template: `<app-data-table
    [value]="rows"
    [columns]="columns"
    [options]="options()"
    [activeRowId]="active()"
    (rowActivated)="activated.push($event)"
    [(selectedRowIds)]="ticked"
  />`,
})
class HostComponent {
  readonly rows: Item[] = [
    { id: 1, name: 'one' },
    { id: 2, name: 'two' },
    { id: 3, name: 'three' },
  ];
  readonly columns: DataTableColDef<Item>[] = [{ colId: 'name', headerKey: 'nav.accounts' }];
  readonly options = signal<DataTableOptions<Item>>({
    getRowId: (row) => row.id,
    emptyKey: 'transactions.empty',
    rowActivation: true,
    rowSelection: { mode: 'multiple' },
  });
  readonly active = signal<number | null>(null);
  readonly ticked = signal<ReadonlySet<string | number>>(new Set());
  readonly activated: Item[] = [];
}

describe('DataTableComponent row activation', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  beforeEach(async () => {
    installMutationObserverMock();
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    document.body.append(fixture.nativeElement as HTMLElement);
    await settle();
  });

  afterEach(() => {
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function rows(): HTMLTableRowElement[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr'));
  }

  function press(row: HTMLElement, key: string): void {
    row.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }

  it('emits the raw row of a plain click and leaves it to the caller to accept it', async () => {
    rows()[1].click();
    await settle();
    expect(host.activated).toEqual([host.rows[1]]);
    expect(host.activated[0]).toBe(host.rows[1]);
    expect(rows()[1].getAttribute('aria-current')).toBeNull();

    host.active.set(2);
    await settle();
    expect(rows()[1].getAttribute('aria-current')).toBe('true');
    expect(rows()[1].classList).toContain('data-table__row--active');
  });

  it('keeps ticking apart: the checkbox and Ctrl-click tick, a click only activates', async () => {
    rows()[0].querySelector('input')?.click();
    rows()[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    await settle();
    expect([...host.ticked()]).toEqual([1, 2]);
    expect(host.activated).toEqual([]);

    rows()[2].click();
    await settle();
    expect([...host.ticked()]).toEqual([1, 2]);
    expect(host.activated).toEqual([host.rows[2]]);
  });

  it('moves the focus with the arrow keys and activates with Enter', () => {
    rows()[0].focus();
    press(rows()[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    press(rows()[1], 'Enter');
    expect(host.activated).toEqual([host.rows[1]]);
    press(rows()[1], 'ArrowUp');
    press(rows()[0], 'ArrowUp');
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('leaves keys to a control inside the row', () => {
    const checkbox: HTMLInputElement | null = rows()[0].querySelector('input');
    if (!checkbox) throw new Error('checkbox not rendered');
    press(checkbox, 'Enter');
    expect(host.activated).toEqual([]);
  });

  it('does nothing when it is off', async () => {
    host.options.update((options) => ({ ...options, rowActivation: false }));
    await settle();
    rows()[0].click();
    expect(host.activated).toEqual([]);
  });

  it('works in a tree, where PrimeNG moves the focus and the toggler stays its own', async () => {
    host.options.set({
      getRowId: (row) => row.id,
      emptyKey: 'transactions.empty',
      rowActivation: true,
      treeData: { getParentId: (row) => (row.id === 2 ? 1 : null), groupColId: 'name' },
    });
    host.active.set(2);
    await settle();
    expect(rows()[1].getAttribute('aria-current')).toBe('true');

    rows()[0].querySelector('button')?.click();
    expect(host.activated).toEqual([]);
    await settle();
    rows()[0].click();
    press(rows()[1], 'Enter');
    expect(host.activated).toEqual([host.rows[0], host.rows[2]]);
  });
});
