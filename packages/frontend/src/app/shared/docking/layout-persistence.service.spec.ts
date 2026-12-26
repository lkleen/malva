import { TestBed } from '@angular/core/testing';
import type { MockInstance } from 'vitest';
import { LoggerService } from '../../core/services/logger.service';
import { createDefaultLayout } from './docking-arrangement';
import {
  LAYOUT_STORAGE,
  LayoutPersistenceService,
  SAVE_DELAY_MS,
} from './layout-persistence.service';
import { LAYOUT } from './testing/docking-layout-fixture';
import { FakeDockview } from './testing/fake-dockview';

const KEY = 'malva.layout.transactions';

describe('LayoutPersistenceService', () => {
  let service: LayoutPersistenceService;
  let stored: Map<string, string>;
  let setItem: MockInstance<(key: string, value: string) => void>;
  let warn: MockInstance<LoggerService['warn']>;
  let dock: FakeDockview;

  beforeEach(() => {
    vi.useFakeTimers();
    stored = new Map();
    const storage = {
      getItem: (key: string): string | null => stored.get(key) ?? null,
      setItem: (key: string, value: string): void => void stored.set(key, value),
      removeItem: (key: string): void => void stored.delete(key),
    } as unknown as Storage;
    setItem = vi.spyOn(storage, 'setItem');
    TestBed.configureTestingModule({
      providers: [{ provide: LAYOUT_STORAGE, useValue: storage }],
    });
    service = TestBed.inject(LayoutPersistenceService);
    warn = vi.spyOn(TestBed.inject(LoggerService), 'warn').mockImplementation(() => undefined);
    dock = new FakeDockview();
  });

  afterEach(() => vi.useRealTimers());

  /** A live arrangement whose JSON a spec can save. */
  function arranged(): FakeDockview {
    const other = new FakeDockview();
    createDefaultLayout({ api: other.api, layout: LAYOUT, title: () => 'title' });
    return other;
  }

  describe('restore', () => {
    it('has nothing to show without a saved layout', () => {
      expect(service.restore(dock.api, LAYOUT)).toBe(false);
      expect(dock.fromJSON).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    });

    it('shows a saved layout and keeps it', () => {
      const saved = arranged();
      dock.groups = saved.groups;
      stored.set(KEY, JSON.stringify(saved.toJSON()));

      expect(service.restore(dock.api, LAYOUT)).toBe(true);
      expect(dock.fromJSON).toHaveBeenCalledWith(saved.toJSON());
      expect(stored.has(KEY)).toBe(true);
    });

    it.each(['{broken', '{}', 'null'])('drops %s and says so in the log', (value: string) => {
      stored.set(KEY, value);

      expect(service.restore(dock.api, LAYOUT)).toBe(false);
      expect(dock.fromJSON).not.toHaveBeenCalled();
      expect(stored.has(KEY)).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('drops a layout dockview fails on, and leaves nothing of it behind', () => {
      stored.set(KEY, JSON.stringify(arranged().toJSON()));
      dock.fromJSON.mockImplementation(() => {
        throw new Error('bad grid');
      });

      expect(service.restore(dock.api, LAYOUT)).toBe(false);
      expect(dock.commands).toContainEqual(['clear']);
      expect(stored.has(KEY)).toBe(false);
    });
  });

  describe('watch', () => {
    let maySave: boolean;
    let stop: () => void;

    beforeEach(() => {
      maySave = true;
      dock = arranged();
      stop = service.watch(dock.api, LAYOUT, () => maySave);
    });

    function change(width: number): void {
      dock.groups[1].width = width;
      dock.emit('layout');
    }

    it('does not save the arrangement it started from', () => {
      dock.emit('layout');
      vi.advanceTimersByTime(SAVE_DELAY_MS);
      stop();
      expect(setItem).not.toHaveBeenCalled();
    });

    it('saves once after a series of changes', () => {
      change(210);
      vi.advanceTimersByTime(SAVE_DELAY_MS - 1);
      change(220);
      vi.advanceTimersByTime(SAVE_DELAY_MS - 1);
      expect(setItem).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);

      expect(setItem).toHaveBeenCalledTimes(1);
      expect(stored.get(KEY)).toBe(JSON.stringify(dock.toJSON()));
    });

    it('does not save while it may not, and keeps what was saved', () => {
      change(210);
      vi.advanceTimersByTime(SAVE_DELAY_MS);
      const before: string | undefined = stored.get(KEY);
      maySave = false;
      change(999);
      vi.advanceTimersByTime(SAVE_DELAY_MS);
      stop();
      expect(stored.get(KEY)).toBe(before);
    });

    it('saves a waiting change when it stops, without asking dockview again', () => {
      change(210);
      const expected: string = JSON.stringify(dock.toJSON());
      dock.groups = [];
      stop();
      expect(stored.get(KEY)).toBe(expected);

      dock.emit('layout');
      vi.advanceTimersByTime(SAVE_DELAY_MS);
      expect(setItem).toHaveBeenCalledTimes(1);
    });

    it('goes on when the browser refuses to store', () => {
      setItem.mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
      change(210);
      expect(() => vi.advanceTimersByTime(SAVE_DELAY_MS)).not.toThrow();
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });
});
