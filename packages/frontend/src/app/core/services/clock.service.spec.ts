import { TestBed } from '@angular/core/testing';
import { ClockService } from './clock.service';

describe('ClockService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-27T10:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves on while the page stays open', () => {
    const clock: ClockService = TestBed.inject(ClockService);
    const start: number = clock.now();
    vi.advanceTimersByTime(60_000);
    expect(clock.now() - start).toBe(60_000);
  });
});
