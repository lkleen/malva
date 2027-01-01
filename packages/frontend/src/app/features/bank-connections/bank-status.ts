import type {
  BankConnection,
  BankConnectionPauseReason,
  ConnectionSyncState,
} from '@malva/shared/contracts/bank-connections';
import { isOutdated } from './sync-age';

/**
 * How one connection is doing. `tan`: the bank wants a TAN; `pin`: a sync waits for the PIN, which
 * is not stored; `rejected`: the bank refused the stored PIN.
 */
export type ConnectionStatus =
  'tan' | 'pin' | 'rejected' | 'syncing' | 'failed' | 'never' | 'outdated' | 'ok';

/** What the footer says about the bank connections. */
export type BankStatusKind = ConnectionStatus | 'none' | 'unknown';

export interface BankStatus {
  readonly kind: BankStatusKind;
  /** The bank the status is about; `null` when it is about all of them. */
  readonly bank: BankConnection | null;
}

/** What this client knows about a connection's sync beyond the connection itself. */
export interface SyncActivity {
  /** The running sync, if one is followed. */
  readonly state: ConnectionSyncState | undefined;
  readonly asksPin: boolean;
}

const PAUSED: Readonly<Record<BankConnectionPauseReason, ConnectionStatus>> = {
  'tan-required': 'tan',
  'consent-expired': 'tan',
  'pin-rejected': 'rejected',
};

/** The most urgent first. */
const URGENCY: readonly ConnectionStatus[] = [
  'tan',
  'pin',
  'rejected',
  'syncing',
  'failed',
  'never',
  'outdated',
  'ok',
];

const NEEDS_USER: ReadonlySet<BankStatusKind> = new Set<BankStatusKind>(['tan', 'pin', 'rejected']);

/** Whether nothing goes on until the user enters a PIN or a TAN. */
export function needsUser(kind: BankStatusKind): boolean {
  return NEEDS_USER.has(kind);
}

/** Whether the status is shown as a problem. */
export function isUrgent(kind: BankStatusKind): boolean {
  return kind === 'failed' || needsUser(kind);
}

export function connectionStatus(
  connection: BankConnection,
  { state, asksPin }: SyncActivity,
  now: number,
): ConnectionStatus {
  if (state !== undefined) return state.challenge === null ? 'syncing' : 'tan';
  if (asksPin) return 'pin';
  if (connection.paused_reason !== null) return PAUSED[connection.paused_reason];
  if (connection.last_sync_status === null) return 'never';
  if (connection.last_sync_status === 'tan-required') return 'tan';
  if (connection.last_sync_status === 'ok' && isOutdated(connection, now)) return 'outdated';
  return connection.last_sync_status;
}

/** The one status worth showing: of several connections, the one that needs the user most. */
export function bankStatus(
  connections: readonly BankConnection[],
  statusOf: (connection: BankConnection) => ConnectionStatus,
): BankStatus {
  if (connections.length === 0) return { kind: 'none', bank: null };
  const all: readonly { readonly kind: ConnectionStatus; readonly bank: BankConnection }[] =
    connections.map((bank: BankConnection) => ({ kind: statusOf(bank), bank }));
  const worst: { readonly kind: ConnectionStatus; readonly bank: BankConnection } = all.reduce(
    (a, b) => (URGENCY.indexOf(b.kind) < URGENCY.indexOf(a.kind) ? b : a),
  );
  return worst.kind === 'ok' ? { kind: 'ok', bank: null } : worst;
}
