import type { StatementImportError } from '@malva/shared/contracts/statements';
import type { TransactionRow } from '@malva/shared/contracts/transactions';

/**
 * The transport-neutral statement model. The CAMT file upload (`camt-parser.ts`) and, later, the
 * FinTS sync both produce it; `statement-merge.ts` stores it.
 */

/** The bank's columns of one booking; `id`, `account_id`, `comment`, `category_id` are Malva's. */
export type StatementEntry = Omit<
  TransactionRow,
  'id' | 'account_id' | 'comment' | 'category_id' | 'bank_reference'
> & {
  /** The bank's own reference of the booking (`AcctSvcrRef`); `null` when it sends none. */
  readonly bank_reference: string | null;
};

export interface StatementAccount {
  /** Upper case, no spaces. */
  readonly iban: string;
  readonly bic: string | null;
  readonly holderName: string | null;
  /** ISO 4217 code, e.g. `EUR`. */
  readonly currency: string;
}

export interface StatementBalance {
  readonly amount: number;
  /** `YYYY-MM-DD`. */
  readonly date: string;
}

export interface ParsedStatement {
  readonly account: StatementAccount;
  /** `report`: camt.052, may hold pending entries; `statement`: camt.053, booked only. */
  readonly kind: 'report' | 'statement';
  /** `YYYY-MM-DD`; from `FrToDt`, else the earliest / latest booking date. */
  readonly from: string;
  readonly to: string;
  readonly openingBalance: StatementBalance | null;
  /** The booked closing balance (`CLBD`). */
  readonly closingBalance: StatementBalance | null;
  /** In document order. */
  readonly entries: readonly StatementEntry[];
}

/** A statement could not be read or imported; `code` is the error the route answers. */
export class StatementError extends Error {
  constructor(
    readonly code: Exclude<StatementImportError['error'], 'busy'>,
    readonly file: string | null,
    message: string,
  ) {
    super(message);
    this.name = 'StatementError';
  }
}
