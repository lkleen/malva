import type {
  BankConnection,
  BankConnectionPauseReason,
  ConnectionSyncState,
} from '@malva/shared/contracts/bank-connections';
import { isOutdated } from '../bank-connections/sync-age';

/** What the footer says about the bank connections, the most urgent first. */
export type BankStatusKind =
  'tan' | 'pin' | 'syncing' | 'failed' | 'never' | 'outdated' | 'ok' | 'none' | 'unknown';

export interface BankStatus {
  readonly kind: BankStatusKind;
  /** The bank the status is about; `null` when it is about all of them. */
  readonly bank: BankConnection | null;
}

const PAUSED: Readonly<Record<BankConnectionPauseReason, 'tan' | 'pin'>> = {
  'tan-required': 'tan',
  'consent-expired': 'tan',
  'pin-rejected': 'pin',
};

const URGENCY: readonly BankStatusKind[] = [
  'tan',
  'pin',
  'syncing',
  'failed',
  'never',
  'outdated',
  'ok',
];

function statusOf(
  connection: BankConnection,
  state: ConnectionSyncState | undefined,
  now: number,
): BankStatusKind {
  if (state !== undefined) return state.challenge === null ? 'syncing' : 'tan';
  if (connection.paused_reason !== null) return PAUSED[connection.paused_reason];
  if (connection.last_sync_status === null) return 'never';
  if (connection.last_sync_status === 'tan-required') return 'tan';
  if (connection.last_sync_status === 'ok' && isOutdated(connection, now)) return 'outdated';
  return connection.last_sync_status;
}

/** The one status worth showing: of several connections, the one that needs the user most. */
export function bankStatus(
  connections: readonly BankConnection[],
  states: ReadonlyMap<number, ConnectionSyncState>,
  now: number,
): BankStatus {
  if (connections.length === 0) return { kind: 'none', bank: null };
  const all: readonly BankStatus[] = connections.map((connection: BankConnection): BankStatus => ({
    kind: statusOf(connection, states.get(connection.id), now),
    bank: connection,
  }));
  const worst: BankStatus = all.reduce((a: BankStatus, b: BankStatus): BankStatus =>
    URGENCY.indexOf(b.kind) < URGENCY.indexOf(a.kind) ? b : a,
  );
  return worst.kind === 'ok' ? { kind: 'ok', bank: null } : worst;
}
