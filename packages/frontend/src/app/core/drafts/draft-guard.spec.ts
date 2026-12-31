import { Dialog } from '@angular/cdk/dialog';
import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Mock } from 'vitest';
import { MeService } from '../services/me.service';
import { type Draft, DraftGuard, draftGuard } from './draft-guard';

interface FakeDraft extends Draft {
  readonly dirty: ReturnType<typeof signal<boolean>>;
  readonly saving: ReturnType<typeof signal<boolean>>;
  readonly save: Mock<() => Promise<boolean>>;
  readonly discard: Mock<() => void>;
}

describe('DraftGuard', () => {
  let guard: DraftGuard;
  let draft: FakeDraft;
  let unregister: () => void;
  const navigable = signal<boolean>(true);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: MeService, useFactory: () => ({ navigable }) }],
    });
    navigable.set(true);
    guard = TestBed.inject(DraftGuard);
    draft = {
      subject: signal('Rent'),
      dirty: signal(true),
      saving: signal(false),
      save: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
      discard: vi.fn(),
    };
    unregister = guard.register(draft);
  });

  afterEach(() => TestBed.inject(Dialog).closeAll());

  async function settle(): Promise<void> {
    TestBed.inject(ApplicationRef).tick();
    await new Promise((resolve) => setTimeout(resolve, 10));
    TestBed.inject(ApplicationRef).tick();
  }

  function dialog(): HTMLElement | null {
    return document.querySelector('app-unsaved-dialog');
  }

  async function choose(label: string): Promise<void> {
    Array.from(dialog()?.querySelectorAll('button') ?? [])
      .find((button) => button.textContent?.trim() === label)
      ?.click();
    await settle();
  }

  it.each([
    { navigable: false, asks: false },
    { navigable: true, asks: true },
  ])('asks on leaving a page only a user with access ($navigable)', async (user) => {
    navigable.set(user.navigable);
    const left: unknown = TestBed.runInInjectionContext(() =>
      (draftGuard as () => boolean | Promise<boolean>)(),
    );
    await settle();
    expect(dialog() !== null).toBe(user.asks);
    if (!user.asks) expect(left).toBe(true);
  });

  it('lets go without a question when nothing is open', async () => {
    draft.dirty.set(false);
    await expect(guard.mayLeave()).resolves.toBe(true);
    draft.dirty.set(true);
    unregister();
    await expect(guard.mayLeave()).resolves.toBe(true);
    expect(dialog()).toBeNull();
  });

  it.each([
    { choice: 'Save', leaves: true, saved: 1, discarded: 0 },
    { choice: 'Discard', leaves: true, saved: 0, discarded: 1 },
    { choice: 'Keep editing', leaves: false, saved: 0, discarded: 0 },
  ])('asks, and "$choice" is done', async ({ choice, leaves, saved, discarded }) => {
    const answer: Promise<boolean> = guard.mayLeave();
    await settle();
    expect(dialog()?.textContent).toContain('“Rent”');
    await choose(choice);
    await expect(answer).resolves.toBe(leaves);
    expect(draft.save).toHaveBeenCalledTimes(saved);
    expect(draft.discard).toHaveBeenCalledTimes(discarded);
  });

  it('asks only about the draft that is left when the others stay', async () => {
    const other: Draft = { ...draft, subject: signal('Food'), dirty: signal(false) };
    guard.register(other);
    await expect(guard.mayLeave(other)).resolves.toBe(true);
    expect(dialog()).toBeNull();
  });

  it('stays when saving fails', async () => {
    draft.save.mockResolvedValue(false);
    const answer: Promise<boolean> = guard.mayLeave();
    await settle();
    await choose('Save');
    await expect(answer).resolves.toBe(false);
  });

  it('asks once for two attempts at the same time', async () => {
    const answers: Promise<boolean>[] = [guard.mayLeave(), guard.mayLeave()];
    await settle();
    expect(document.querySelectorAll('app-unsaved-dialog').length).toBe(1);
    await choose('Discard');
    await expect(Promise.all(answers)).resolves.toEqual([true, true]);
  });

  it('waits for a save that is running instead of asking', async () => {
    draft.saving.set(true);
    await expect(guard.mayLeave()).resolves.toBe(true);
    expect(dialog()).toBeNull();
  });

  it('has the browser ask before the tab closes, only with unsaved input', () => {
    const close = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(close()).toBe(true);
    draft.dirty.set(false);
    expect(close()).toBe(false);
  });
});
