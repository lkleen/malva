/**
 * One FinTS login at a bank, as `GET /api/bank-connections` serves it. The columns of the
 * `bank_connections` table under their DB names, except the encrypted PIN and the bank's parameter
 * data (`banking_information`), which never leave the backend; `has_pin` says whether a PIN is
 * stored. The accounts of a connection are the accounts whose `bank_connection_id` points to it.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */
export interface BankConnection {
  id: number;
  /** The bank's BLZ (8 digits). */
  bank_code: string;
  bank_name: string;
  /** The bank's FinTS PIN/TAN server address. */
  server_url: string;
  /** The online-banking user ID (Anmeldename / Legitimations-ID). */
  login_name: string;
  /** The customer ID, when the bank uses one different from `login_name`. */
  customer_id: string | null;
  /** The bank's code of the chosen TAN method (security function, e.g. `902`). */
  tan_method: string;
  /** The TAN medium (e.g. the device name), when the method needs one. */
  tan_medium: string | null;
  /** Whether an encrypted PIN is stored; automatic sync needs one. */
  has_pin: boolean;
  sync_interval: SyncInterval;
  /** Why automatic sync is paused; `null` while it runs normally. */
  paused_reason: BankConnectionPauseReason | null;
  /** `YYYY-MM-DD`: until when the bank's TAN consent (usually 90 days) is valid, when known. */
  consent_valid_until: string | null;
  /** ISO timestamp of the last finished sync, `null` before the first one. */
  last_sync_at: string | null;
  last_sync_status: SyncRunStatus | null;
  /** ISO timestamp. */
  created_at: string;
}

/** How often a connection syncs by itself; `off` = only on "Sync now". */
export type SyncInterval = 'off' | '6h' | 'daily' | 'weekly';

/** Why a connection's automatic sync stopped until the user acts. */
export type BankConnectionPauseReason = 'tan-required' | 'pin-rejected' | 'consent-expired';

/** How a sync run ended. */
export type SyncRunStatus = 'ok' | 'failed' | 'tan-required';

/** What started a sync run. */
export type SyncRunTrigger = 'manual' | 'scheduled' | 'setup';

/** One row of the `sync_runs` table: a finished or running sync of one connection. */
export interface SyncRun {
  id: number;
  bank_connection_id: number;
  trigger: SyncRunTrigger;
  /** ISO timestamp. */
  started_at: string;
  /** ISO timestamp; `null` while the run is still going. */
  ended_at: string | null;
  /** `null` while the run is still going. */
  status: SyncRunStatus | null;
  /** Transactions stored by this run. */
  new_count: number;
  /** A machine-readable error code when the run failed, never a bank message with personal data. */
  error_code: string | null;
}
