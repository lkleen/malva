import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import type { About } from '@malva/shared/contracts/about';
import type { DatePresetList, TableDensities } from '@malva/shared/contracts/user-settings';
import type {
  TaxSection,
  TaxSectionCode,
  TaxSectionUpdateRequest,
  TaxTag,
} from '@malva/shared/contracts/tax-tags';
import type {
  AppUser,
  Me,
  UserRoleRequest,
  DatabaseConnectionResponse,
  DatabaseConnectionTestRequest,
  DatabaseConnectionTestResponse,
  DatabaseConnectionUpdateRequest,
} from '@malva/shared/contracts/user';
import type {
  HibiscusImportResult,
  HibiscusSource,
  HibiscusTestResponse,
  ImportStatus,
} from '@malva/shared/contracts/import';
import type {
  StatementImportRequest,
  StatementImportResult,
  StatementPreviewResponse,
} from '@malva/shared/contracts/statements';
import type { AccountRow, AccountTypeUpdateRequest } from '@malva/shared/contracts/accounts';
import type {
  BankAccountLinksRequest,
  BankAccountProposal,
  BankConnection,
  BankConnectionPinRequest,
  BankConnectionSettingsRequest,
  BankConnectionSetupCompleteRequest,
  BankConnectionSetupCompleteResponse,
  BankConnectionSetupStartRequest,
  BankConnectionSetupState,
  BankDirectoryEntry,
  ConnectionSyncState,
  SyncNowRequest,
  SyncRun,
  TanAnswerRequest,
  TanMethodChoiceRequest,
  TanMethodOption,
} from '@malva/shared/contracts/bank-connections';
import type {
  CategoryCreateRequest,
  CategoryRow,
  CategoryUpdateRequest,
} from '@malva/shared/contracts/categories';
import type {
  TransactionAssignRequest,
  TransactionRow,
  TransactionUpdateRequest,
  TransactionsResponse,
} from '@malva/shared/contracts/transactions';

/**
 * Turns the columnar `GET /api/transactions` payload back into raw rows, pairing each value with
 * its column name. Throws on a row whose length does not match `columns` — a malformed payload is
 * an error, never a partial row.
 */
export function toTransactionRows(response: TransactionsResponse): TransactionRow[] {
  const { columns, rows } = response;
  return rows.map((values: TransactionsResponse['rows'][number], index: number) => {
    if (values.length !== columns.length) {
      throw new Error(
        `Transaction row ${index} has ${values.length} values for ${columns.length} columns`,
      );
    }
    // The backend contract guarantees `columns` are exactly `TransactionRow`'s keys and each row
    // holds their values in that order; this is the one place that relies on it.
    return Object.fromEntries(
      columns.map((column: keyof TransactionRow, i: number) => [column, values[i]]),
    ) as unknown as TransactionRow;
  });
}

/**
 * Thin wrapper around HttpClient for every `/api/*` endpoint documented in
 * docs/architecture.md. Keeps request/response shapes and URL building in one place so
 * components never assemble query params or endpoint paths themselves.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  getMe(): Observable<Me> {
    return this.http.get<Me>('/api/me');
  }

  /** Which Malva is running. */
  getAbout(): Observable<About> {
    return this.http.get<About>('/api/about');
  }

  getAccounts(): Observable<AccountRow[]> {
    return this.http.get<AccountRow[]>('/api/accounts');
  }

  getBankConnections(): Observable<BankConnection[]> {
    return this.http.get<BankConnection[]>('/api/bank-connections');
  }

  // --- Bank connections: every failure carries a `BankConnectionError` body. -----------------

  /** The bank directory: name, BLZ or BIC search. */
  searchBanks(query: string): Observable<BankDirectoryEntry[]> {
    return this.http.get<BankDirectoryEntry[]>('/api/banks', {
      params: new HttpParams().set('q', query),
    });
  }

  /** Starts a setup session; the PIN stays in server memory only. `409` `busy`, `demo-mode`. */
  startBankSetup(request: BankConnectionSetupStartRequest): Observable<BankConnectionSetupState> {
    return this.http.post<BankConnectionSetupState>('/api/bank-connections/setup', request);
  }

  /** The current setup state; polled while it is `connecting`. `404` `no-setup`. */
  getBankSetup(): Observable<BankConnectionSetupState> {
    return this.http.get<BankConnectionSetupState>('/api/bank-connections/setup');
  }

  chooseBankSetupTanMethod(request: TanMethodChoiceRequest): Observable<BankConnectionSetupState> {
    return this.http.post<BankConnectionSetupState>(
      '/api/bank-connections/setup/tan-method',
      request,
    );
  }

  /** Answers the setup's TAN challenge; an empty body confirms a decoupled approval. */
  answerBankSetupTan(request: TanAnswerRequest): Observable<BankConnectionSetupState> {
    return this.http.post<BankConnectionSetupState>('/api/bank-connections/setup/tan', request);
  }

  /** Saves the connection and its links and starts the first sync; answers `201`. */
  completeBankSetup(
    request: BankConnectionSetupCompleteRequest,
  ): Observable<BankConnectionSetupCompleteResponse> {
    return this.http.post<BankConnectionSetupCompleteResponse>(
      '/api/bank-connections/setup/complete',
      request,
    );
  }

  /** Cancels the setup session; answers `204`. */
  cancelBankSetup(): Observable<void> {
    return this.http.delete<void>('/api/bank-connections/setup');
  }

  getBankConnectionTanMethods(id: number): Observable<TanMethodOption[]> {
    return this.http.get<TanMethodOption[]>(`/api/bank-connections/${id}/tan-methods`);
  }

  /** Answers the updated connection; `409` `conflict` when `request.expected` is stale. */
  updateBankConnectionSettings(
    id: number,
    request: BankConnectionSettingsRequest,
  ): Observable<BankConnection> {
    return this.http.put<BankConnection>(`/api/bank-connections/${id}/settings`, request);
  }

  /** Stores a new PIN, encrypted; answers `204`. */
  setBankConnectionPin(id: number, request: BankConnectionPinRequest): Observable<void> {
    return this.http.put<void>(`/api/bank-connections/${id}/pin`, request);
  }

  /** Forgets the stored PIN; the interval becomes `off`. Answers `204`. */
  forgetBankConnectionPin(id: number): Observable<void> {
    return this.http.delete<void>(`/api/bank-connections/${id}/pin`);
  }

  getBankConnectionAccounts(id: number): Observable<BankAccountProposal[]> {
    return this.http.get<BankAccountProposal[]>(`/api/bank-connections/${id}/accounts`);
  }

  /** Replaces the connection's links; answers `204`. */
  updateBankConnectionAccounts(id: number, request: BankAccountLinksRequest): Observable<void> {
    return this.http.put<void>(`/api/bank-connections/${id}/accounts`, request);
  }

  /**
   * "Sync now"; answers `202` once the run started (follow it with `getBankConnectionSync`).
   * `409` `busy`, `400` `pin-required`.
   */
  syncBankConnection(id: number, request: SyncNowRequest): Observable<void> {
    return this.http
      .post<unknown>(`/api/bank-connections/${id}/sync`, request)
      .pipe(map((): void => undefined));
  }

  getBankConnectionSync(id: number): Observable<ConnectionSyncState> {
    return this.http.get<ConnectionSyncState>(`/api/bank-connections/${id}/sync`);
  }

  /** Answers the running sync's TAN challenge; an empty body confirms a decoupled approval. */
  answerBankConnectionSyncTan(
    id: number,
    request: TanAnswerRequest,
  ): Observable<ConnectionSyncState> {
    return this.http.post<ConnectionSyncState>(`/api/bank-connections/${id}/sync/tan`, request);
  }

  getBankConnectionRuns(id: number): Observable<SyncRun[]> {
    return this.http.get<SyncRun[]>(`/api/bank-connections/${id}/runs`);
  }

  /** Removes the login, PIN and history; the accounts stay. Answers `204`. */
  deleteBankConnection(id: number): Observable<void> {
    return this.http.delete<void>(`/api/bank-connections/${id}`);
  }

  /** `409` when the account's type is no longer `request.expected`. */
  updateAccountType(id: number, request: AccountTypeUpdateRequest): Observable<void> {
    return this.http.put<void>(`/api/accounts/${id}/type`, request);
  }

  getTransactions(): Observable<TransactionRow[]> {
    return this.http.get<TransactionsResponse>('/api/transactions').pipe(map(toTransactionRows));
  }

  /** Saves an edit to one transaction; the backend answers `204 No Content`, `409` on a stale `expected`. */
  updateTransaction(id: number, request: TransactionUpdateRequest): Observable<void> {
    return this.http.patch<void>(`/api/transactions/${id}`, request);
  }

  /** Assigns one category to many transactions; `204` on success, `409` when any row's `expected` is stale. */
  assignCategory(request: TransactionAssignRequest): Observable<void> {
    return this.http.post<void>('/api/transactions/assign-category', request);
  }

  getCategories(): Observable<CategoryRow[]> {
    return this.http.get<CategoryRow[]>('/api/categories');
  }

  /** Answers `201 Created` with the new row as stored. */
  createCategory(request: CategoryCreateRequest): Observable<CategoryRow> {
    return this.http.post<CategoryRow>('/api/categories', request);
  }

  /** Saves an edit to one category; `204` on success, `409` when `expected` is stale, `400` `{ error: 'cycle' }` for a parent cycle. */
  updateCategory(id: number, request: CategoryUpdateRequest): Observable<void> {
    return this.http.put<void>(`/api/categories/${id}`, request);
  }

  /** The backend answers the stored list, or the defaults when the user has none stored. */
  getDatePresets(): Observable<DatePresetList> {
    return this.http.get<DatePresetList>('/api/settings/date-presets');
  }

  /** Replaces the whole list; the backend answers `204 No Content`. */
  saveDatePresets(presets: DatePresetList): Observable<void> {
    return this.http.put<void>('/api/settings/date-presets', presets);
  }

  /** Deletes the stored list so the defaults apply again; answers `204 No Content`. */
  resetDatePresets(): Observable<void> {
    return this.http.delete<void>('/api/settings/date-presets');
  }

  getTableDensities(): Observable<TableDensities> {
    return this.http.get<TableDensities>('/api/settings/table-densities');
  }

  /** The body is the whole map; the backend answers `204 No Content`. */
  saveTableDensities(densities: TableDensities): Observable<void> {
    return this.http.put<void>('/api/settings/table-densities', densities);
  }

  getTaxTags(): Observable<TaxTag[]> {
    return this.http.get<TaxTag[]>('/api/tax-tags');
  }

  /** The user's tax sections, ordered by code. */
  getTaxSections(): Observable<TaxSection[]> {
    return this.http.get<TaxSection[]>('/api/tax-sections');
  }

  /** Answers `201 Created` with the section as stored; `409` `{ error: 'duplicate' }` for a taken code. */
  createTaxSection(section: TaxSection): Observable<TaxSection> {
    return this.http.post<TaxSection>('/api/tax-sections', section);
  }

  /** `204` on success; `409` with a TaxSectionError when `expected` is stale or the new code is taken. */
  updateTaxSection(code: TaxSectionCode, request: TaxSectionUpdateRequest): Observable<void> {
    return this.http.put<void>(`/api/tax-sections/${encodeURIComponent(code)}`, request);
  }

  /** `204` on success; `409` `{ error: 'in-use' }` while a category is tagged with it. */
  deleteTaxSection(code: TaxSectionCode): Observable<void> {
    return this.http.delete<void>(`/api/tax-sections/${encodeURIComponent(code)}`);
  }

  /** The database settings (no password) and the operator's host allowlist. Owners only. */
  getDatabase(): Observable<DatabaseConnectionResponse> {
    return this.http.get<DatabaseConnectionResponse>('/api/database');
  }

  /** `204`; `400` `host-not-allowed` or a `DatabaseConnectionTestResponse`; `409` `busy`. */
  saveDatabase(request: DatabaseConnectionUpdateRequest): Observable<void> {
    return this.http.put<void>('/api/database', request);
  }

  testDatabase(request: DatabaseConnectionTestRequest): Observable<DatabaseConnectionTestResponse> {
    return this.http.post<DatabaseConnectionTestResponse>('/api/database/test', request);
  }

  /** Asks the owners for a role; answers `204`, also when already asked. */
  requestAccess(): Observable<void> {
    return this.http.post<void>('/api/access-request', null);
  }

  /** The users and the open access requests. Owners only, like the two below. */
  getUsers(): Observable<AppUser[]> {
    return this.http.get<AppUser[]>('/api/users');
  }

  /** `204`; `404` `unknown-user`, `409` `last-owner`. */
  setUserRole(username: string, request: UserRoleRequest): Observable<void> {
    return this.http.put<void>(`/api/users/${encodeURIComponent(username)}`, request);
  }

  /** Declines a request or removes a user; `204`, with the errors of {@link setUserRole}. */
  removeUser(username: string): Observable<void> {
    return this.http.delete<void>(`/api/users/${encodeURIComponent(username)}`);
  }

  /** Whether an import may start now (`available`) or why not (`reason`). */
  getImportStatus(): Observable<ImportStatus> {
    return this.http.get<ImportStatus>('/api/import/status');
  }

  /** Connects to the Hibiscus database without importing; `400` `host-not-allowed`; `409` `busy`. */
  testHibiscusImport(source: HibiscusSource): Observable<HibiscusTestResponse> {
    return this.http.post<HibiscusTestResponse>('/api/import/hibiscus/test', source);
  }

  /** `409` `not-empty`, `demo-mode` or `busy`; `400` `host-not-allowed` or `source-failed`. */
  importHibiscus(source: HibiscusSource): Observable<HibiscusImportResult> {
    return this.http.post<HibiscusImportResult>('/api/import/hibiscus', source);
  }

  /** What importing CAMT statements would do; nothing is written. `400`/`409` carry a `StatementImportError`. */
  previewCamt(req: StatementImportRequest): Observable<StatementPreviewResponse> {
    return this.http.post<StatementPreviewResponse>('/api/import/camt/preview', req);
  }

  /** Imports CAMT statements, all files in one transaction. `400`/`409` carry a `StatementImportError`. */
  importCamt(req: StatementImportRequest): Observable<StatementImportResult> {
    return this.http.post<StatementImportResult>('/api/import/camt', req);
  }
}
