import type { SyncInterval } from '@malva/shared/contracts/bank-connections';
import { bankConnection } from './bank-connections.fixture';
import { isOutdated } from './sync-age';

const NOW: number = Date.parse('2026-12-27T12:00:00Z');

describe('isOutdated', () => {
  it.each<[SyncInterval, string, boolean]>([
    ['off', '2026-12-26T12:30:00Z', false],
    ['off', '2026-12-23T12:00:00Z', true],
    ['6h', '2026-12-27T05:30:00Z', false],
    ['6h', '2026-12-27T04:30:00Z', true],
    ['daily', '2026-12-26T11:30:00Z', false],
    ['daily', '2026-12-26T10:30:00Z', true],
    ['weekly', '2026-12-21T12:00:00Z', false],
    ['weekly', '2026-12-20T10:30:00Z', true],
  ])('auto sync %s, last synced %s: %s', (sync_interval, last_sync_at, outdated) => {
    expect(isOutdated(bankConnection({ sync_interval, last_sync_at }), NOW)).toBe(outdated);
  });

  it('refuses a connection that was never synced', () => {
    expect(() => isOutdated(bankConnection(), NOW)).toThrow('has not been synced');
  });
});
