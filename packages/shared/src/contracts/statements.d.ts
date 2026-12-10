/**
 * Importing CAMT bank statements (camt.052 account reports, camt.053 statements) exported from
 * online banking into the user's Malva database. Unlike the Hibiscus import this works on a
 * database that already holds data: bookings already stored are recognised and skipped.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */

/** One uploaded file: its name (for messages only) and its XML text. */
export interface StatementFile {
  readonly name: string;
  readonly xml: string;
}

/** Body of `POST /api/import/camt/preview` and `POST /api/import/camt`: 1–20 files. */
export interface StatementImportRequest {
  readonly files: readonly StatementFile[];
}

/** Which Malva account a statement goes to: an existing one, or one created from the statement. */
export type StatementTargetAccount =
  { readonly kind: 'existing'; readonly id: number } | { readonly kind: 'create' };

/** What importing one statement (one `Rpt` or `Stmt` of a file) does, or did. */
export interface StatementSummary {
  /** The file the statement came from. */
  readonly file: string;
  readonly iban: string;
  readonly account: StatementTargetAccount;
  /** `report`: camt.052 (may hold pending bookings); `statement`: camt.053. */
  readonly kind: 'report' | 'statement';
  /** `YYYY-MM-DD`, the statement period. */
  readonly from: string;
  readonly to: string;
  /** Booked entries in the statement. */
  readonly entries: number;
  /** Booked entries not stored yet: inserted on import. */
  readonly new: number;
  /** Booked entries already stored: skipped. */
  readonly duplicates: number;
  /** Pending entries: they replace the account's stored pending rows in the period. */
  readonly pending: number;
}

/** `POST /api/import/camt/preview`: what an import would do; nothing is written. */
export interface StatementPreviewResponse {
  readonly statements: readonly StatementSummary[];
}

/** `POST /api/import/camt`: what the import did; all files in one transaction. */
export interface StatementImportResult {
  readonly statements: readonly StatementSummary[];
  /** Accounts created for IBANs Malva did not know. */
  readonly createdAccounts: number;
}

/**
 * Error body. `invalid-xml` / `unsupported-format` / `invalid-statement`: a file could not be read
 * (`400`, `file` names it); `ambiguous-account`: several accounts have the statement's IBAN
 * (`409`, `file` names it); `demo-mode`, `busy`: `409`.
 */
export interface StatementImportError {
  readonly error:
    | 'invalid-xml'
    | 'unsupported-format'
    | 'invalid-statement'
    | 'ambiguous-account'
    | 'demo-mode'
    | 'busy';
  readonly file?: string;
  readonly message?: string;
}
