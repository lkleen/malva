import type {
  AccountBalanceResponse,
  AccountType,
  Balance,
  BankAccount,
  BankAnswer,
  BankingInformation,
  ClientResponse,
  CreditCardStatement,
  CreditCardStatementResponse,
  FinTSClient,
  FinTSConfig,
  Statement,
  StatementResponse,
  SynchronizeResponse,
  Transaction,
} from 'lib-fints' with { 'resolution-mode': 'import' };
import type { BankAccountKind, TanMethodOption } from '@malva/shared/contracts/bank-connections';
import { roundToCents } from '../import/hibiscus-mapping';
import type { StatementBalance, StatementEntry } from '../statements/statement';
import { FintsError, UnreadableAnswerError } from './fints-session';
import { runLibraryCall } from './library-console';
import type { LibraryOutcome } from './library-console';
import type {
  BankMessage,
  ChallengeImage,
  FintsAccountRef,
  FintsBankAccount,
  FintsErrorCode,
  FintsLogin,
  FintsSession,
  FintsSessionFactory,
  FintsSessionParams,
  FintsStatement,
  FintsStatementRequest,
  FintsSynchronization,
  PendingChallenge,
} from './fints-session';

/**
 * `FintsSession` against a real bank, on top of `lib-fints`. Read-only: it calls only the dialog
 * (synchronize), TAN, balance and statement methods of `FinTSClient` — `lib-fints-session.spec.ts`
 * fails the build when this file names any other client method.
 *
 * `lib-fints` is ESM-only and this backend compiles to CommonJS, so its types are imported with
 * `resolution-mode: 'import'` and the module itself is loaded with a dynamic `import()` on the
 * first bank dialog.
 */

type LibFints = typeof import('lib-fints', { with: { 'resolution-mode': 'import' } });
type TanMethod = FinTSConfig['availableTanMethods'][number];

/** Status poll delay for a decoupled TAN when the bank states none. */
const DEFAULT_DECOUPLED_POLL_SECONDS = 5;
/** Never poll a bank faster than this, whatever it states. */
const MIN_DECOUPLED_POLL_SECONDS = 2;
/** FinTS allows at most 5 characters for the product version. */
const MAX_PRODUCT_VERSION_LENGTH = 5;
/** `TanMediaRequirement.Required` of lib-fints (a runtime enum, not importable here). */
const TAN_MEDIA_REQUIRED = 2;
/** The business transaction whose BPD parameters (HITANS) describe the TAN methods. */
const TAN_TRANSACTION = 'HKTAN';

/**
 * Bank return codes for a wrong PIN ("PIN falsch", "Signatur falsch"). Together with the next list
 * they cover the codes hbci4java reads as a failed login (9340, 9930, 9931, 9942). An unknown one
 * would let scheduled syncs repeat a wrong PIN until the bank locks the login.
 */
const PIN_REJECTED_CODES: ReadonlySet<number> = new Set([9340, 9931, 9942]);
/** Bank return codes for an unknown or locked login ("Zugang gesperrt", "Kunde unbekannt"). */
const LOGIN_REJECTED_CODES: ReadonlySet<number> = new Set([3938, 9930, 9938]);

/** chipTAN methods with an optical flicker code or a USB reader, which Malva cannot show. */
const UNSUPPORTED_ZKA_METHOD = /^HHD(OPT|USB)/i;
const UNSUPPORTED_METHOD_NAME = /optisch|optic|flicker|usb/i;

const KIND_BY_ACCOUNT_TYPE: Readonly<Record<`${AccountType}`, BankAccountKind>> = {
  CheckingAccount: 'checking',
  SavingsAccount: 'savings',
  FixedDepositAccount: 'savings',
  HomeSavingsContract: 'savings',
  SecuritiesAccount: 'securities',
  InvestmentCompanyFund: 'securities',
  LoanMortgageAccount: 'loan',
  CreditCardAccount: 'credit_card',
  InsurancePolicy: 'other',
  Miscellaneous: 'other',
};

/** What the factory needs besides a login: the DK product registration. */
export interface LibFintsSessionConfig {
  /** `null` when this build has no product ID: every session then throws `fints-unavailable`. */
  readonly productId: string | null;
  /** At most 5 characters, see `fintsProductVersion`. */
  readonly productVersion: string;
}

/** The FinTS product version for a package version: its major.minor (at most 5 characters). */
export function fintsProductVersion(packageVersion: string): string {
  const version: string = packageVersion.split('.').slice(0, 2).join('.');
  if (version.length > MAX_PRODUCT_VERSION_LENGTH) {
    throw new Error(`FinTS product version "${version}" is longer than 5 characters`);
  }
  return version;
}

/**
 * The production `FintsSessionFactory`. Creating a session throws
 * `FintsError('fints-unavailable')` when `config.productId` is `null`, so no dialog ever reaches a
 * bank without Malva's own registration.
 */
export function createLibFintsSessionFactory(config: LibFintsSessionConfig): FintsSessionFactory {
  fintsProductVersion(config.productVersion);
  return (params: FintsSessionParams): FintsSession => {
    const productId: string | null = config.productId;
    if (productId === null) {
      throw new FintsError(
        'fints-unavailable',
        'This build has no FinTS product ID, so it cannot talk to banks',
      );
    }
    return new LibFintsSession(params, { productId, productVersion: config.productVersion });
  };
}

// --- Mapping lib-fints data -------------------------------------------------------------------

/** The fields Malva reads of one HITANS TAN method (lib-fints does not export the type). */
interface HitansMethodView {
  readonly secFunc: number;
  readonly zkaMethod?: string;
  readonly methodName: string;
}

function hitansMethods(info: BankingInformation): readonly HitansMethodView[] {
  const params: unknown = info.bpd?.allowedTransactions.find(
    (transaction: { transId: string }) => transaction.transId === TAN_TRANSACTION,
  )?.params;
  if (typeof params !== 'object' || params === null) return [];
  const methods: unknown = (params as Record<string, unknown>)['tanMethods'];
  return Array.isArray(methods) ? (methods as HitansMethodView[]) : [];
}

/** The TAN methods the bank offers this login (BPD methods filtered by the 3920 list). */
function availableTanMethods(info: BankingInformation): TanMethod[] {
  const bpd: BankingInformation['bpd'] = info.bpd;
  if (bpd === undefined) return [];
  return bpd.supportedTanMethods.filter((method: TanMethod) =>
    bpd.availableTanMethodIds.includes(method.id),
  );
}

/** `false` for chipTAN flicker and USB methods, by the HITANS ZKA method name or the name. */
function isSupportedTanMethod(method: TanMethod, info: BankingInformation): boolean {
  const hitans: HitansMethodView | undefined = hitansMethods(info).find(
    (candidate: HitansMethodView) => candidate.secFunc === method.id,
  );
  const zkaMethod: string = hitans?.zkaMethod ?? '';
  return !UNSUPPORTED_ZKA_METHOD.test(zkaMethod) && !UNSUPPORTED_METHOD_NAME.test(method.name);
}

export function describeTanMethods(info: BankingInformation): TanMethodOption[] {
  return availableTanMethods(info).map((method: TanMethod): TanMethodOption => ({
    id: String(method.id),
    name: method.name,
    decoupled: method.isDecoupled,
    media: [...method.activeTanMedia],
    media_required: method.tanMediaRequirement === TAN_MEDIA_REQUIRED,
    supported: isSupportedTanMethod(method, info),
  }));
}

function parseTanMethodId(tanMethod: string): number {
  if (!/^\d+$/.test(tanMethod)) throw new Error(`"${tanMethod}" is not a TAN method code`);
  return Number(tanMethod);
}

function toBankingInformation(value: unknown): BankingInformation {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as Record<string, unknown>)['systemId'] !== 'string'
  ) {
    throw new Error('The stored FinTS banking information is malformed');
  }
  return value as BankingInformation;
}

function emptyToNull(value: string | undefined): string | null {
  return value === undefined || value === '' ? null : value;
}

/** A bank reference; `NONREF` (MT940) and `NOTPROVIDED` (CAMT) mean none. */
function reference(value: string | undefined): string | null {
  return value === 'NONREF' || value === 'NOTPROVIDED' ? null : emptyToNull(value);
}

function accountKey(ref: FintsAccountRef): string {
  return ref.subaccount === null ? ref.accountNumber : `${ref.accountNumber}/${ref.subaccount}`;
}

function sameAccount(account: BankAccount, ref: FintsAccountRef): boolean {
  return (
    account.accountNumber === ref.accountNumber &&
    emptyToNull(account.subAccountId) === ref.subaccount
  );
}

/**
 * The bank's account object for a reference. A bank can list one account twice with the same number
 * and sub-account (comdirect does so with credit cards): the first entry counts, as in lib-fints.
 */
function findBankAccount(info: BankingInformation, ref: FintsAccountRef): BankAccount {
  const match: BankAccount | undefined = info.upd?.bankAccounts.find((account: BankAccount) =>
    sameAccount(account, ref),
  );
  if (match === undefined) {
    throw new FintsError('bank-refused', `The bank no longer lists account ${accountKey(ref)}`);
  }
  return match;
}

/** `YYYY-MM-DD` from local date parts (MT940, CAMT and card entries are parsed as local dates). */
function localDate(date: Date): string {
  const month: string = String(date.getMonth() + 1).padStart(2, '0');
  const day: string = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** `YYYY-MM-DD` from UTC date parts (lib-fints decodes FinTS dates, e.g. HISAL's, as UTC). */
function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** A `YYYY-MM-DD` day as lib-fints encodes it (UTC date parts). */
function toFintsDate(day: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`"${day}" is not a YYYY-MM-DD date`);
  return new Date(`${day}T00:00:00Z`);
}

type StatementSource = 'account' | 'credit-card';

function statementSource(client: FinTSClient, account: BankAccount): StatementSource | null {
  const kind: BankAccountKind = KIND_BY_ACCOUNT_TYPE[account.accountType];
  if (kind === 'securities') return null;
  const accountStatements: boolean = client.canGetAccountStatements(account);
  const cardStatements: boolean = client.canGetCreditCardStatements(account);
  if (kind === 'credit_card' && cardStatements) return 'credit-card';
  if (accountStatements) return 'account';
  return cardStatements ? 'credit-card' : null;
}

function toFintsBankAccount(client: FinTSClient, account: BankAccount): FintsBankAccount {
  return {
    accountNumber: account.accountNumber,
    subaccount: emptyToNull(account.subAccountId),
    iban: emptyToNull(account.iban),
    bic: emptyToNull(account.bic),
    name: emptyToNull(account.product),
    holderName: account.holder1,
    currency: account.currency,
    kind: KIND_BY_ACCOUNT_TYPE[account.accountType],
    syncable: statementSource(client, account) !== null,
  };
}

/**
 * lib-fints's CAMT parser fills a missing opening balance with 0 on the closing balance's date
 * (sharing that `Date` object), a missing closing balance with the opening balance object, and a
 * missing booked closing balance with the available one. Only balances the bank really sent
 * count; MT940 statements may lack the opening balance altogether.
 */
function sentOpeningBalance(statement: Statement): Balance | null {
  const opening: Balance | undefined = statement.openingBalance as Balance | undefined;
  const closing: Balance | undefined = statement.closingBalance as Balance | undefined;
  if (opening === undefined) return null;
  if (closing !== undefined && opening !== closing && opening.date === closing.date) return null;
  return opening;
}

function sentClosingBalance(statement: Statement): Balance | null {
  const closing: Balance | undefined = statement.closingBalance as Balance | undefined;
  const opening: Balance | undefined = statement.openingBalance as Balance | undefined;
  if (closing === undefined || closing === opening) return null;
  return closing === statement.availableBalance ? null : closing;
}

function toStatementEntry(transaction: Transaction): StatementEntry {
  const e2eReference: string | null = reference(transaction.e2eReference);
  const customerReference: string | null = reference(transaction.customerReference);
  return {
    booking_date: localDate(transaction.entryDate),
    value_date: localDate(transaction.valueDate),
    amount: transaction.amount,
    balance: null,
    counterparty_name: emptyToNull(transaction.remoteName),
    counterparty_name2: null,
    counterparty_account: emptyToNull(transaction.remoteAccountNumber),
    counterparty_bank_code: emptyToNull(transaction.remoteBankId),
    purpose: emptyToNull(transaction.purpose),
    booking_text: emptyToNull(transaction.bookingText),
    transaction_code: emptyToNull(transaction.transactionCode),
    end_to_end_id: e2eReference,
    purpose_code: null,
    // lib-fints's CAMT parser copies the end-to-end ID here; keep only a distinct reference.
    customer_reference: customerReference === e2eReference ? null : customerReference,
    mandate_id: reference(transaction.mandateReference),
    // MT940 `CRED+` (outgoing) or `DEBT+` (incoming): only the former is a creditor ID.
    creditor_id: transaction.amount < 0 ? emptyToNull(transaction.remoteIdentifier) : null,
    pending: false,
    bank_reference: reference(transaction.bankReference),
  };
}

/** Booked entries with the running balance from each statement's opening balance, oldest first. */
export function toFintsStatement(statements: readonly Statement[]): FintsStatement {
  const entries: StatementEntry[] = statements.flatMap((statement: Statement) => {
    let balance: number | null = sentOpeningBalance(statement)?.value ?? null;
    return statement.transactions.map((transaction: Transaction): StatementEntry => {
      const entry: StatementEntry = toStatementEntry(transaction);
      if (balance === null) return entry;
      balance = roundToCents(balance + entry.amount);
      return { ...entry, balance };
    });
  });
  const last: Statement | undefined = statements.at(-1);
  const closing: Balance | null = last === undefined ? null : sentClosingBalance(last);
  return {
    entries: sortOldestFirst(entries),
    closingBalance:
      closing === null ? null : { amount: closing.value, date: localDate(closing.date) },
  };
}

function toCardEntry(card: CreditCardStatement): StatementEntry {
  return {
    booking_date: localDate(card.transactionDate),
    value_date: localDate(card.valueDate),
    amount: card.amount,
    balance: null,
    counterparty_name: emptyToNull(card.remoteName),
    counterparty_name2: null,
    counterparty_account: null,
    counterparty_bank_code: null,
    purpose: emptyToNull(card.purpose),
    booking_text: null,
    transaction_code: null,
    end_to_end_id: null,
    purpose_code: null,
    customer_reference: null,
    mandate_id: null,
    creditor_id: null,
    pending: false,
    bank_reference: emptyToNull(card.reference),
  };
}

/** Credit card entries (DKKKU/HKKKU) and the card's balance from the same response. */
export function toCardStatement(response: CreditCardStatementResponse): FintsStatement {
  const balance: CreditCardStatementResponse['balance'] | undefined = response.balance as
    CreditCardStatementResponse['balance'] | undefined;
  return {
    entries: sortOldestFirst(response.statements.map(toCardEntry)),
    closingBalance:
      balance === undefined ? null : { amount: balance.balance, date: utcDate(balance.date) },
  };
}

/** A stable sort by booking date: same-day entries keep the bank's sequence. */
function sortOldestFirst(entries: readonly StatementEntry[]): StatementEntry[] {
  return [...entries].sort((a: StatementEntry, b: StatementEntry) =>
    a.booking_date.localeCompare(b.booking_date),
  );
}

// --- Errors -----------------------------------------------------------------------------------

/** Replaces every secret (PIN, TANs) in a message, in case a bank or library echoes one. */
function redact(message: string, secrets: readonly string[]): string {
  return secrets
    .filter((secret: string) => secret !== '')
    .reduce((text: string, secret: string) => text.split(secret).join('***'), message);
}

function refusalCode(answers: readonly BankAnswer[]): FintsErrorCode {
  if (answers.some((answer: BankAnswer) => PIN_REJECTED_CODES.has(answer.code))) {
    return 'pin-rejected';
  }
  if (answers.some((answer: BankAnswer) => LOGIN_REJECTED_CODES.has(answer.code))) {
    return 'login-rejected';
  }
  return 'bank-refused';
}

function describeAnswers(answers: readonly BankAnswer[]): string {
  const errors: BankAnswer[] = answers.filter((answer: BankAnswer) => answer.code >= 9000);
  const shown: readonly BankAnswer[] = errors.length > 0 ? errors : answers;
  if (shown.length === 0) return 'no return code';
  return shown.map((answer: BankAnswer) => `${answer.code} ${answer.text}`).join('; ');
}

/** `lib-fints` reaches the bank with `fetch`: a failed request or a non-2xx status. */
function unreachableMessage(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  if (error instanceof TypeError && error.message === 'fetch failed') {
    const cause: unknown = error.cause;
    const detail: string = cause instanceof Error ? `: ${cause.message}` : '';
    return `The bank's FinTS server could not be reached${detail}`;
  }
  const status: RegExpExecArray | null = /^Request failed with status code (\d+)/.exec(
    error.message,
  );
  return status === null ? null : `The bank's FinTS server answered HTTP ${status[1]}`;
}

// --- The session ------------------------------------------------------------------------------

interface ProductRegistration {
  readonly productId: string;
  readonly productVersion: string;
}

/** One exchange with the bank: its first call, and how it continues after a TAN. */
interface Exchange<T extends ClientResponse> {
  /** What the bank was asked for, for error messages: "the balance". */
  readonly subject: string;
  readonly start: () => Promise<T>;
  readonly continueWith: (reference: string, tan: string | undefined) => Promise<T>;
}

interface ChallengeState {
  readonly method: TanMethod | undefined;
  /** How many times the prompt was already asked in this exchange. */
  readonly polls: number;
}

class LibFintsSession implements FintsSession {
  private readonly login: FintsLogin;
  private readonly params: FintsSessionParams;
  private clientPromise: Promise<FinTSClient> | null = null;
  private client: FinTSClient | null = null;
  /** Every TAN typed in this session, to be removed from whatever the bank echoes. */
  private readonly typedTans: string[] = [];
  /** The method to select once the bank's methods are known (`selectTanMethod` or the login). */
  private tanChoice: { readonly id: number; readonly medium: string | null } | null;

  constructor(
    params: FintsSessionParams,
    private readonly product: ProductRegistration,
  ) {
    this.params = params;
    this.login = params.login;
    this.tanChoice =
      this.login.tanMethod === null
        ? null
        : { id: parseTanMethodId(this.login.tanMethod), medium: this.login.tanMedium };
  }

  async synchronize(): Promise<FintsSynchronization> {
    const client: FinTSClient = await this.loadClient();
    const sync: Exchange<SynchronizeResponse> = {
      subject: 'the synchronization',
      start: () => client.synchronize(),
      continueWith: (ref: string, tan: string | undefined) => client.synchronizeWithTan(ref, tan),
    };
    await this.exchange(sync);
    if (client.config.tanMethodId === undefined && this.applyTanChoice(client)) {
      // Without a TAN method the bank sends no account list: synchronize again with one.
      await this.exchange(sync);
    }
    return this.describe(client);
  }

  selectTanMethod(tanMethod: string, tanMedium: string | null): void {
    const id: number = parseTanMethodId(tanMethod);
    const info: BankingInformation = this.currentBankingInformation();
    if (info.bpd === undefined) {
      throw new Error('Synchronize with the bank before selecting a TAN method');
    }
    const method: TanMethod | undefined = availableTanMethods(info).find(
      (candidate: TanMethod) => candidate.id === id,
    );
    if (method === undefined) {
      throw new FintsError(
        'unsupported-tan-method',
        `The bank does not offer TAN method ${id} for this login`,
      );
    }
    if (!isSupportedTanMethod(method, info)) {
      throw new FintsError(
        'unsupported-tan-method',
        `TAN method ${id} (${method.name}) needs a chipTAN flicker code or reader`,
      );
    }
    this.tanChoice = { id, medium: tanMedium };
    if (this.client !== null) this.applyTanChoice(this.client);
  }

  async getStatements(request: FintsStatementRequest): Promise<FintsStatement> {
    const client: FinTSClient = await this.loadClient();
    const account: BankAccount = findBankAccount(client.config.bankingInformation, request.account);
    const source: StatementSource | null = statementSource(client, account);
    if (source === null) {
      throw new Error('The bank offers no statements for a linked account');
    }
    const from: Date | undefined = request.from === null ? undefined : toFintsDate(request.from);
    const to: Date = toFintsDate(request.to);
    if (source === 'account') {
      const response: StatementResponse = await this.exchange({
        subject: 'the account statements',
        start: () => client.getAccountStatements(account, from, to),
        continueWith: (ref: string, tan: string | undefined) =>
          client.getAccountStatementsWithTan(ref, tan),
      });
      return toFintsStatement(response.statements);
    }
    // lib-fints declares `StatementResponse` but answers a `CreditCardStatementResponse`.
    const response: CreditCardStatementResponse = await this.exchange({
      subject: 'the credit card statements',
      start: async () =>
        (await client.getCreditCardStatements(
          account,
          from,
          to,
        )) as unknown as CreditCardStatementResponse,
      continueWith: async (ref: string, tan: string | undefined) =>
        (await client.getCreditCardStatementsWithTan(
          ref,
          tan,
        )) as unknown as CreditCardStatementResponse,
    });
    return toCardStatement(response);
  }

  async getBalance(ref: FintsAccountRef): Promise<StatementBalance | null> {
    const client: FinTSClient = await this.loadClient();
    const account: BankAccount = findBankAccount(client.config.bankingInformation, ref);
    if (!client.canGetAccountBalance(account)) return null;
    const response: AccountBalanceResponse = await this.exchange({
      subject: 'the balance',
      start: () => client.getAccountBalance(account),
      continueWith: (reference: string, tan: string | undefined) =>
        client.getAccountBalanceWithTan(reference, tan),
    });
    if (response.balance === undefined) {
      throw new FintsError('bank-refused', `The bank sent no balance for ${accountKey(ref)}`);
    }
    return { amount: response.balance.balance, date: utcDate(response.balance.date) };
  }

  bankingInformation(): unknown {
    return this.client === null
      ? this.login.bankingInformation
      : this.client.config.bankingInformation;
  }

  private currentBankingInformation(): BankingInformation {
    if (this.client !== null) return this.client.config.bankingInformation;
    if (this.login.bankingInformation === null) {
      throw new Error('Synchronize with the bank before selecting a TAN method');
    }
    return toBankingInformation(this.login.bankingInformation);
  }

  /** The client, created on first use; concurrent callers share one creation. */
  private loadClient(): Promise<FinTSClient> {
    this.clientPromise ??= this.createClient();
    return this.clientPromise;
  }

  private async createClient(): Promise<FinTSClient> {
    // lib-fints is ESM-only and this backend is CommonJS: load it with a dynamic import.
    const lib: LibFints = await import('lib-fints');
    const client: FinTSClient = new lib.FinTSClient(this.createConfig(lib));
    this.client = client;
    if (client.config.tanMethodId !== undefined) this.applyTanChoice(client);
    return client;
  }

  private createConfig(lib: LibFints): FinTSConfig {
    const { login, product } = this;
    const customerId: string | undefined = login.customerId ?? undefined;
    if (login.bankingInformation === null) {
      return lib.FinTSConfig.forFirstTimeUse(
        product.productId,
        product.productVersion,
        login.serverUrl,
        login.bankCode,
        login.loginName,
        login.pin,
        customerId,
      );
    }
    const info: BankingInformation = toBankingInformation(login.bankingInformation);
    const tanMethodId: number | undefined = this.tanChoice?.id;
    const known: boolean =
      tanMethodId !== undefined &&
      availableTanMethods(info).some((method: TanMethod) => method.id === tanMethodId);
    return lib.FinTSConfig.fromBankingInformation(
      product.productId,
      product.productVersion,
      info,
      login.loginName,
      login.pin,
      known ? tanMethodId : undefined,
      undefined,
      customerId,
    );
  }

  /**
   * Selects the chosen TAN method and medium on the client when the bank offers the method;
   * returns whether it did. A medium the bank has not listed yet (it lists them only once a method
   * is selected) is set as is; one missing from a list it sent is refused.
   */
  private applyTanChoice(client: FinTSClient): boolean {
    const choice: { readonly id: number; readonly medium: string | null } | null = this.tanChoice;
    if (choice === null) return false;
    const info: BankingInformation = client.config.bankingInformation;
    const method: TanMethod | undefined = availableTanMethods(info).find(
      (candidate: TanMethod) => candidate.id === choice.id,
    );
    if (method === undefined) return false;
    client.selectTanMethod(choice.id);
    if (choice.medium === null) return true;
    if (method.activeTanMedia.includes(choice.medium)) {
      client.selectTanMedia(choice.medium);
    } else if (method.activeTanMedia.length === 0) {
      client.config.tanMediaName = choice.medium;
    } else {
      throw new FintsError(
        'unsupported-tan-method',
        `The bank does not list the TAN medium "${choice.medium}" for method ${choice.id}`,
      );
    }
    return true;
  }

  private describe(client: FinTSClient): FintsSynchronization {
    const info: BankingInformation = client.config.bankingInformation;
    const tanMethodId: number | undefined = client.config.tanMethodId;
    if (tanMethodId !== undefined && info.upd === undefined) {
      throw new FintsError('bank-refused', 'The bank sent no account list (UPD)');
    }
    return {
      tanMethods: describeTanMethods(info),
      tanMethod: tanMethodId === undefined ? null : String(tanMethodId),
      accounts:
        tanMethodId === undefined
          ? []
          : (info.upd?.bankAccounts ?? []).map((account: BankAccount) =>
              toFintsBankAccount(client, account),
            ),
      bankingInformation: info,
    };
  }

  /**
   * Runs one exchange, answering TAN challenges through the prompt until the bank stops asking;
   * throws a `FintsError` when the bank refused it.
   */
  private async exchange<T extends ClientResponse>(calls: Exchange<T>): Promise<T> {
    let response: T = await this.call(calls.start);
    let polls = 0;
    while (response.requiresTan) {
      const tanReference: string | undefined = response.tanReference;
      if (tanReference === undefined) {
        throw new FintsError(
          'bank-refused',
          `The bank asked for a TAN for ${calls.subject} without a reference`,
        );
      }
      const method: TanMethod | undefined = this.client?.config.selectedTanMethod;
      const challenge: PendingChallenge = toChallenge(response, { method, polls });
      const tan: string | undefined = await this.params.prompt.request(challenge);
      if (tan === undefined && challenge.kind !== 'decoupled') {
        throw new Error('The TAN prompt answered a TAN challenge without a TAN');
      }
      if (tan !== undefined) this.typedTans.push(tan);
      polls += 1;
      response = await this.call(() => calls.continueWith(tanReference, tan));
    }
    this.params.prompt.settled(response.success);
    if (!response.success) {
      const message = `The bank refused ${calls.subject}: ${describeAnswers(response.bankAnswers)}`;
      throw new FintsError(
        refusalCode(response.bankAnswers),
        this.redact(message),
        response.bankAnswers.map((answer: BankAnswer): number => answer.code),
      );
    }
    return response;
  }

  /**
   * One bank call; a network failure becomes `bank-unreachable`, an answer the library could not
   * read `unreadable-answer`, anything else propagates. The bank's return codes and texts of an
   * answer are reported to `onBankAnswers`.
   */
  private async call<T extends ClientResponse>(request: () => Promise<T>): Promise<T> {
    const outcome: LibraryOutcome<T> = await runLibraryCall(request);
    if (outcome.complaint !== null) throw new UnreadableAnswerError(outcome.complaint);
    if (outcome.status === 'returned') {
      this.params.onBankAnswers(
        outcome.value.bankAnswers.map((answer: BankAnswer): BankMessage => ({
          code: answer.code,
          text: this.redact(answer.text),
        })),
      );
      return outcome.value;
    }
    const unreachable: string | null = unreachableMessage(outcome.error);
    if (unreachable === null) throw outcome.error;
    throw new FintsError('bank-unreachable', this.redact(unreachable));
  }

  private redact(message: string): string {
    return redact(message, [this.login.pin, ...this.typedTans]);
  }
}

function toChallengeImage(response: ClientResponse): ChallengeImage | null {
  const photo: ClientResponse['tanPhoto'] = response.tanPhoto;
  if (photo === undefined || !photo.mimeType.startsWith('image/') || photo.image.length === 0) {
    return null;
  }
  return { mimeType: photo.mimeType, bytes: photo.image };
}

/**
 * The prompt's view of a TAN challenge. lib-fints reads every HHD UC challenge as a photo, so a
 * chipTAN flicker code shows up as a "photo" without an image MIME type: that is refused.
 */
function toChallenge(response: ClientResponse, state: ChallengeState): PendingChallenge {
  const message: string | null = emptyToNull(response.tanChallenge);
  if (state.method?.isDecoupled === true) {
    const decoupled: TanMethod['decoupled'] = state.method.decoupled;
    // lib-fints reports a delay the bank did not state as 0.
    const stated: number =
      (state.polls === 0
        ? decoupled?.waitingSecondsBeforeFirstStatusRequest
        : decoupled?.waitingSecondsBetweenStatusRequests) ?? 0;
    const seconds: number = stated > 0 ? stated : DEFAULT_DECOUPLED_POLL_SECONDS;
    return {
      kind: 'decoupled',
      message,
      image: null,
      pollDelayMs: Math.max(seconds, MIN_DECOUPLED_POLL_SECONDS) * 1000,
    };
  }
  const image: ChallengeImage | null = toChallengeImage(response);
  if (image === null && response.tanChallengeHhdUc !== undefined) {
    throw new FintsError(
      'unsupported-tan-method',
      'The bank sent a chipTAN flicker code, which Malva cannot show; choose another TAN method',
    );
  }
  return { kind: image === null ? 'tan' : 'phototan', message, image, pollDelayMs: null };
}
