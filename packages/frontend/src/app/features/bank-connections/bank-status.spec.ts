import type { BankConnection, ConnectionSyncState } from '@malva/shared/contracts/bank-connections';
import { bankConnection, syncState } from './bank-connections.fixture';
import {
  type BankStatus,
  bankStatus as worstOf,
  connectionStatus,
  isUrgent,
  needsUser,
} from './bank-status';

const NO_RUNS: ReadonlyMap<number, ConnectionSyncState> = new Map();
const SYNCED = '2026-12-27T10:00:00Z';
const NOW: number = Date.parse('2026-12-27T12:00:00Z');

function bankStatus(
  connections: readonly BankConnection[],
  states: ReadonlyMap<number, ConnectionSyncState>,
  now: number,
): BankStatus {
  return worstOf(connections, (connection) =>
    connectionStatus(connection, { state: states.get(connection.id), asksPin: false }, now),
  );
}

describe('bankStatus', () => {
  it('says when there is no connection', () => {
    expect(bankStatus([], NO_RUNS, NOW)).toEqual({ kind: 'none', bank: null });
  });

  it('speaks of all connections only when every one is fine', () => {
    const fine = bankConnection({ id: 1, last_sync_at: SYNCED, last_sync_status: 'ok' });
    expect(bankStatus([fine], NO_RUNS, NOW)).toEqual({ kind: 'ok', bank: null });
    const fresh = bankConnection({ id: 2, bank_name: 'Neue Bank' });
    expect(bankStatus([fine, fresh], NO_RUNS, NOW)).toEqual({ kind: 'never', bank: fresh });
  });

  it('names the bank whose last sync is too long ago', () => {
    const fine = bankConnection({ id: 1, last_sync_at: SYNCED, last_sync_status: 'ok' });
    const old = bankConnection({
      id: 2,
      sync_interval: 'off',
      last_sync_at: '2026-12-23T10:00:00Z',
      last_sync_status: 'ok',
    });
    expect(bankStatus([fine, old], NO_RUNS, NOW)).toEqual({ kind: 'outdated', bank: old });
  });

  it.each([
    [{ paused_reason: 'tan-required' as const }, 'tan'],
    [{ paused_reason: 'consent-expired' as const }, 'tan'],
    [{ paused_reason: 'pin-rejected' as const }, 'rejected'],
    [{ last_sync_status: 'tan-required' as const }, 'tan'],
    [{ last_sync_status: 'failed' as const }, 'failed'],
  ])('maps %o to %s', (overrides, kind) => {
    expect(bankStatus([bankConnection(overrides)], NO_RUNS, NOW).kind).toBe(kind);
  });

  it('shows a running sync, and an open TAN before everything else', () => {
    const failed = bankConnection({ id: 1, bank_name: 'A', last_sync_status: 'failed' });
    const running = bankConnection({
      id: 2,
      bank_name: 'B',
      last_sync_at: SYNCED,
      last_sync_status: 'ok',
    });
    expect(bankStatus([failed, running], new Map([[2, syncState()]]), NOW)).toEqual({
      kind: 'syncing',
      bank: running,
    });
    const challenge = { kind: 'decoupled', message: null, image: null } as const;
    expect(bankStatus([failed, running], new Map([[2, syncState({ challenge })]]), NOW)).toEqual({
      kind: 'tan',
      bank: running,
    });
  });

  it('says that a PIN is asked for, unless the sync runs already', () => {
    const connection = bankConnection({ paused_reason: 'pin-rejected' });
    expect(connectionStatus(connection, { state: undefined, asksPin: true }, NOW)).toBe('pin');
    expect(connectionStatus(connection, { state: syncState(), asksPin: true }, NOW)).toBe(
      'syncing',
    );
  });

  it('knows which ones need the user', () => {
    expect((['tan', 'pin', 'rejected'] as const).every(needsUser)).toBe(true);
    expect(needsUser('failed')).toBe(false);
    expect(isUrgent('failed')).toBe(true);
    expect(isUrgent('outdated')).toBe(false);
  });
});
