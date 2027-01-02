import type { AccountType } from './accounts';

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

// --- Bank directory --------------------------------------------------------------------------

/** One bank of `GET /api/banks?q=` (name, BLZ or BIC search over the Bundesbank BLZ list). */
export interface BankDirectoryEntry {
  /** BLZ, 8 digits. */
  bank_code: string;
  name: string;
  city: string | null;
  bic: string | null;
  /** The bank's FinTS PIN/TAN address when Malva knows it; the user enters it otherwise. */
  server_url: string | null;
}

// --- TAN --------------------------------------------------------------------------------------

/** A TAN method the bank offers this login. */
export interface TanMethodOption {
  /** The bank's security function code, e.g. `902`; what `BankConnection.tan_method` stores. */
  id: string;
  name: string;
  /** Approved in the banking app instead of typing a TAN (pushTAN, app approval). */
  decoupled: boolean;
  /** Active TAN media (device names) for this method. */
  media: readonly string[];
  /** Whether one of `media` must be chosen. */
  media_required: boolean;
  /** `false` for methods Malva cannot show, such as chipTAN flicker codes. */
  supported: boolean;
}

/** `tan`: type a TAN (SMS, mobile); `phototan`: scan `image`, type the TAN; `decoupled`: approve in the app. */
export type TanChallengeKind = 'tan' | 'phototan' | 'decoupled';

/** An open TAN challenge. Held in server memory only, never stored. */
export interface TanChallenge {
  kind: TanChallengeKind;
  /** The bank's prompt text. */
  message: string | null;
  /** `phototan` only: the image as a `data:` URL. */
  image: string | null;
}

/** Body of the TAN answer routes; `tan` is omitted for a decoupled challenge ("I approved it"). */
export interface TanAnswerRequest {
  tan?: string;
}

// --- Bank accounts and links ------------------------------------------------------------------

/** The bank's kind of an account (from the UPD); banks often report only `other`. */
export type BankAccountKind =
  'checking' | 'savings' | 'credit_card' | 'securities' | 'loan' | 'other';

/** One account the bank reports for a login, matched against Malva's accounts. */
export interface BankAccountProposal {
  /** Stable key within the login: `<account number>/<sub-account>`; what a link refers to. */
  key: string;
  iban: string | null;
  account_number: string;
  subaccount: string | null;
  /** The bank's product name, e.g. `Visa-Karte`. */
  name: string | null;
  holder_name: string;
  currency: string;
  kind: BankAccountKind;
  /** Whether Malva can fetch this account's statements read-only; `false` e.g. for a Depot. */
  syncable: boolean;
  /** The Malva account it matches (same IBAN, else same account number), or is linked to. */
  account_id: number | null;
  /** A suggestion for the new account's type; the user decides. */
  suggested_type: AccountType | null;
}

/** What to do with one bank account; accounts without a link are skipped. */
export type BankAccountLinkTarget =
  | { kind: 'existing'; account_id: number }
  | { kind: 'new'; label: string | null; type: AccountType | null }
  | { kind: 'skip' };

export interface BankAccountLinkRequest {
  /** `BankAccountProposal.key`. */
  key: string;
  target: BankAccountLinkTarget;
}

/** Body of `PUT /api/bank-connections/:id/accounts`: the complete new set of links. */
export interface BankAccountLinksRequest {
  links: readonly BankAccountLinkRequest[];
}

// --- Setup ------------------------------------------------------------------------------------

/** Body of `POST /api/bank-connections/setup`. The PIN stays in server memory during the setup. */
export interface BankConnectionSetupStartRequest {
  bank_code: string;
  bank_name: string;
  server_url: string;
  login_name: string;
  customer_id: string | null;
  pin: string;
}

/** Body of `POST /api/bank-connections/setup/tan-method`. */
export interface TanMethodChoiceRequest {
  tan_method: string;
  tan_medium: string | null;
}

/**
 * The user's setup session, as every setup route answers it. `connecting`: a bank dialog is
 * running, poll `GET /api/bank-connections/setup`.
 */
export type BankConnectionSetupState =
  | { step: 'connecting' }
  | { step: 'tan-method'; tan_methods: readonly TanMethodOption[] }
  | { step: 'tan'; challenge: TanChallenge }
  | { step: 'accounts'; accounts: readonly BankAccountProposal[] }
  /** `trace_id`: of the request whose dialog failed, not of the poll that reports it. */
  | { step: 'failed'; error: BankConnectionErrorCode; trace_id: string | null };

/** How far back the first sync goes. */
export type FirstSyncDepth = 'all' | 'since-last-transaction';

/** Body of `POST /api/bank-connections/setup/complete`. */
export interface BankConnectionSetupCompleteRequest extends BankAccountLinksRequest {
  sync_interval: SyncInterval;
  /** Store the PIN encrypted so automatic sync can run; required for any interval but `off`. */
  store_pin: boolean;
  first_sync: FirstSyncDepth;
}

/** `201` body of `POST /api/bank-connections/setup/complete`; the first sync has started. */
export interface BankConnectionSetupCompleteResponse {
  connection_id: number;
}

// --- Settings and sync ------------------------------------------------------------------------

/** The user-editable settings of a connection. */
export interface BankConnectionSettings {
  sync_interval: SyncInterval;
  tan_method: string;
  tan_medium: string | null;
}

/** Body of `PUT /api/bank-connections/:id/settings`; `409 conflict` when `expected` is stale. */
export interface BankConnectionSettingsRequest {
  expected: BankConnectionSettings;
  next: BankConnectionSettings;
}

/** Body of `PUT /api/bank-connections/:id/pin`. */
export interface BankConnectionPinRequest {
  pin: string;
}

/** Body of `POST /api/bank-connections/:id/sync`; `pin` is required when none is stored. */
export interface SyncNowRequest {
  pin?: string;
}

/** `GET /api/bank-connections/:id/sync`: whether a run is going and its open challenge. */
export interface ConnectionSyncState {
  running: boolean;
  /** The id of the running run, else of the last one; `null` before the first. */
  run_id: number | null;
  challenge: TanChallenge | null;
  /**
   * What happened in the run `run_id` names, oldest first; empty when the server no longer has it.
   * Held in server memory only: the last run of each connection.
   */
  messages: readonly SyncMessage[];
}

interface SyncMessageBase {
  /** Ascending within a run. */
  seq: number;
  /** ISO timestamp. */
  at: string;
}

/**
 * One line of a run's protocol: a step of Malva's, or (`bank`) a return code with the bank's own
 * text. `account` is the name to show for the account being fetched; `count` the bookings the bank
 * sent for it, stored before or not; `from` the first day asked for (`YYYY-MM-DD`, `null` for all the
 * bank has); `overlap_days` how many days before the account's newest booked transaction that is, 0
 * when nothing is fetched again on purpose; `new_count` the transactions the run stored. A `bank` text may quote personal data:
 * it is never logged or stored.
 */
export type SyncMessage = SyncMessageBase &
  (
    | { kind: 'connecting' }
    | { kind: 'tan-requested' }
    | { kind: 'tan-accepted' }
    | { kind: 'fetching'; account: string }
    | {
        kind: 'fetched';
        account: string;
        count: number;
        from: string | null;
        overlap_days: number;
      }
    | { kind: 'storing' }
    | { kind: 'done'; new_count: number }
    | { kind: 'failed'; error: BankConnectionErrorCode | 'tan-required'; trace_id: string | null }
    | { kind: 'bank'; code: number; text: string }
  );

// --- Errors -----------------------------------------------------------------------------------

/**
 * Error codes of the bank-connection routes (`{ error }` body). `demo-mode`: no bank connections in
 * demo mode; `busy`: a sync or setup is already running; `no-setup`: no setup session (or it
 * expired); `wrong-step`: the setup is not at that step; `no-challenge`: no TAN is asked for;
 * `pin-required`: "Sync now" without a stored PIN; `pin-rejected` / `login-rejected`: the bank
 * refused the PIN or user ID; `bank-refused`: any other bank refusal; `bank-unreachable`: no
 * answer from the server URL; `unsupported-tan-method`: e.g. chipTAN flicker; `tan-expired`: a TAN
 * was not answered in time; `fints-unavailable`: this build has no
 * FinTS product ID; `invalid`: the request body or a link list is not valid; `unreadable-answer`:
 * Malva could not read what the bank sent; `internal`: an unexpected error in Malva.
 */
export type BankConnectionErrorCode =
  | 'demo-mode'
  | 'not-found'
  | 'conflict'
  | 'busy'
  | 'no-setup'
  | 'wrong-step'
  | 'no-challenge'
  | 'pin-required'
  | 'pin-rejected'
  | 'login-rejected'
  | 'bank-refused'
  | 'bank-unreachable'
  | 'unreadable-answer'
  | 'unsupported-tan-method'
  | 'tan-expired'
  | 'fints-unavailable'
  | 'invalid'
  | 'internal';

export interface BankConnectionError {
  error: BankConnectionErrorCode;
}
