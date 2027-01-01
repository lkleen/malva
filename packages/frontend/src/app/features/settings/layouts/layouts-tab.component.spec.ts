import { LiveAnnouncer } from '@angular/cdk/a11y';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { MockInstance } from 'vitest';
import { LAYOUT_STORAGE } from '../../../shared/docking/layout-persistence.service';
import { LayoutsTabComponent } from './layouts-tab.component';

describe('LayoutsTabComponent', () => {
  let stored: Map<string, string>;
  let fixture: ComponentFixture<LayoutsTabComponent>;
  let announce: MockInstance<LiveAnnouncer['announce']>;

  beforeEach(async () => {
    stored = new Map([
      ['malva.layout.accounts', '{}'],
      ['malva.layout.categories', '{}'],
      ['unrelated', 'x'],
    ]);
    const storage = {
      getItem: (key: string): string | null => stored.get(key) ?? null,
      removeItem: (key: string): void => void stored.delete(key),
    } as unknown as Storage;
    TestBed.configureTestingModule({
      imports: [LayoutsTabComponent],
      providers: [{ provide: LAYOUT_STORAGE, useValue: storage }],
    });
    announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce').mockResolvedValue();
    fixture = TestBed.createComponent(LayoutsTabComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
  });

  function rows(): string[] {
    const items: NodeListOf<HTMLElement> = fixture.nativeElement.querySelectorAll('li');
    return Array.from(items).map((item: HTMLElement): string =>
      Array.from(item.querySelectorAll('span'))
        .map((part: HTMLElement): string => part.textContent.trim())
        .join(': '),
    );
  }

  function button(view: string): HTMLButtonElement {
    const found: HTMLButtonElement | null = fixture.nativeElement.querySelector(
      `button[aria-label="Reset the layout of ${view}"]`,
    );
    if (!found) throw new Error(`no reset button for ${view}`);
    return found;
  }

  it('lists every docked view and whether it was rearranged', () => {
    expect(rows()).toEqual([
      'Overview: Default',
      'Bank connections: Default',
      'Accounts: Customized',
      'Transactions: Default',
      'Categories: Customized',
    ]);
    expect(button('Overview').getAttribute('aria-disabled')).toBe('true');
    expect(button('Accounts').hasAttribute('aria-disabled')).toBe(false);
  });

  it('forgets only the layout of the chosen view and says so', async () => {
    button('Accounts').click();
    await fixture.whenStable();

    expect([...stored.keys()]).toEqual(['malva.layout.categories', 'unrelated']);
    expect(rows()[2]).toBe('Accounts: Default');
    expect(announce).toHaveBeenCalledExactlyOnceWith('Layout of Accounts reset');
  });

  it('does nothing for a view that has its default layout', () => {
    button('Overview').click();
    expect(stored.size).toBe(3);
    expect(announce).not.toHaveBeenCalled();
  });

  it('follows changes made in another window', async () => {
    stored.set('malva.layout.overview', '{}');
    window.dispatchEvent(new Event('storage'));
    await fixture.whenStable();
    expect(rows()[0]).toBe('Overview: Customized');
  });
});
