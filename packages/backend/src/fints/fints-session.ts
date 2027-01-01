import type {
  BankAccountKind,
  BankConnectionErrorCode,
  TanChallengeKind,
  TanMethodOption,
} from '@malva/shared/contracts/bank-connections';
import type { StatementBalance, StatementEntry } from '../statements/statement';
import type { LibraryComplaint } from './library-console';

/**
 * The FinTS dialogs Malva has with a bank, independent of `lib-fints`. Read-only by design: the
 * interface offers synchronization, statements and balances, nothing that sends an order.
 * `lib-fints-session.ts` implements it against a real bank, `fake-bank.ts` for the specs.
 */

/** A bank login with the PIN in clear text; lives only for one session. */
export interface FintsLogin {
  /** BLZ, 8 digits. */
  readonly bankCode: string;
  /** `https://…` FinTS PIN/TAN address. */
  readonly serverUrl: string;
  readonly loginName: string;
  readonly customerId: string | null;
  readonly pin: string;
  /** The security function code, `null` before the user chose one. */
  readonly tanMethod: string | null;
  readonly tanMedium: string | null;
  /** The bank parameter data (BPD/UPD) from an earlier dialog, `null` on first contact. */
  readonly bankingInformation: unknown;
}

/** A photoTAN image; held in memory only, never stored or logged. */
export interface ChallengeImage {
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

/** A TAN challenge as a session hands it to its prompt. */
export interface PendingChallenge {
  readonly kind: TanChallengeKind;
  readonly message: string | null;
  readonly image: ChallengeImage | null;
  /** Decoupled only: how long to wait before asking the bank for the approval status again. */
  readonly pollDelayMs: number | null;
}

/**
 * How a session asks for a TAN. `request` resolves with the TAN, or with `undefined` for a
 * decoupled challenge when it is time to ask the bank again; it rejects with a `FintsError`
 * (`tan-expired`) after the timeout, or with a `TanRequiredError` when nobody can answer
 * (a scheduled run). `settled` is called once the order needs no further TAN; `accepted` is `false`
 * when the bank refused the order.
 */
export interface TanPrompt {
  request(challenge: PendingChallenge): Promise<string | undefined>;
  settled(accepted: boolean): void;
}

/** How a bank names an account: number and sub-account together (a Depot shares the number). */
export interface FintsAccountRef {
  readonly accountNumber: string;
  readonly subaccount: string | null;
}

/** One account from the bank's UPD. */
export interface FintsBankAccount extends FintsAccountRef {
  readonly iban: string | null;
  readonly bic: string | null;
  /** The bank's product name. */
  readonly name: string | null;
  readonly holderName: string;
  readonly currency: string;
  readonly kind: BankAccountKind;
  /**
   * Whether its statements can be fetched read-only: account statements (HKCAZ/HKKAZ), or credit
   * card statements (DKKKU) for a card. `false` for a Depot and anything else.
   */
  readonly syncable: boolean;
}

/** The result of a synchronization. */
export interface FintsSynchronization {
  /** The TAN methods the bank offers this login. */
  readonly tanMethods: readonly TanMethodOption[];
  /** The method in use; `null` until one is selected. */
  readonly tanMethod: string | null;
  /** Empty until a TAN method is selected and the second synchronization went through. */
  readonly accounts: readonly FintsBankAccount[];
  /** The BPD/UPD to store, so the next session starts without a first synchronization. */
  readonly bankingInformation: unknown;
}

/** Booked statements of one account, both dates inclusive (`YYYY-MM-DD`). */
export interface FintsStatementRequest {
  readonly account: FintsAccountRef;
  /** `null` = as far back as the bank allows. */
  readonly from: string | null;
  readonly to: string;
}

export interface FintsStatement {
  /** Booked entries only, oldest first. */
  readonly entries: readonly StatementEntry[];
  readonly closingBalance: StatementBalance | null;
}

/** One login's dialogs. Every method may ask for a TAN through the session's `TanPrompt`. */
export interface FintsSession {
  /**
   * Synchronizes with the bank. Without a TAN method it fetches the BPD and lists the methods;
   * after `selectTanMethod` it also fetches the accounts (may ask for a TAN).
   */
  synchronize(): Promise<FintsSynchronization>;
  /** Throws `FintsError('unsupported-tan-method')` for a method Malva cannot show. */
  selectTanMethod(tanMethod: string, tanMedium: string | null): void;
  getStatements(request: FintsStatementRequest): Promise<FintsStatement>;
  /** HKSAL; `null` when the bank does not offer a balance for the account. */
  getBalance(account: FintsAccountRef): Promise<StatementBalance | null>;
  /** The current BPD/UPD, to store after the session. */
  bankingInformation(): unknown;
}

/** One return code of a bank response with the bank's text. */
export interface BankMessage {
  readonly code: number;
  /** May quote personal data: never log or store it. */
  readonly text: string;
}

export interface FintsSessionParams {
  readonly login: FintsLogin;
  readonly prompt: TanPrompt;
  /**
   * Called after every bank response, also one that asks for a TAN or refuses the order, before
   * the session acts on it. The PIN and the typed TANs are already removed from the texts.
   */
  readonly onBankAnswers: (answers: readonly BankMessage[]) => void;
}

export type FintsSessionFactory = (params: FintsSessionParams) => FintsSession;

export type FintsErrorCode = Extract<
  BankConnectionErrorCode,
  | 'pin-rejected'
  | 'login-rejected'
  | 'bank-refused'
  | 'bank-unreachable'
  | 'unreadable-answer'
  | 'unsupported-tan-method'
  | 'tan-expired'
  | 'fints-unavailable'
>;

/** A bank dialog failed. The message may carry the bank's return codes, never the PIN or a TAN. */
export class FintsError extends Error {
  constructor(
    readonly code: FintsErrorCode,
    message: string,
    /** The bank's numeric return codes; safe to log, unlike their texts. */
    readonly bankCodes: readonly number[] = [],
  ) {
    super(message);
    this.name = 'FintsError';
  }
}

/** The library could not read the bank's answer; `complaint` says where, never what. */
export class UnreadableAnswerError extends FintsError {
  constructor(readonly complaint: LibraryComplaint) {
    super('unreadable-answer', "The bank's answer could not be read");
  }
}

/** The fields of a `FintsError` that are safe to log. */
export function loggableDetails(error: FintsError): Record<string, unknown> {
  return {
    bankCodes: error.bankCodes,
    ...(error instanceof UnreadableAnswerError ? { complaint: error.complaint } : {}),
  };
}

/** A TAN was needed where nobody can answer it (a scheduled run); the connection gets paused. */
export class TanRequiredError extends Error {
  constructor() {
    super('The bank asked for a TAN during an unattended sync');
    this.name = 'TanRequiredError';
  }
}
