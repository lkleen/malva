import type { BankConnectionErrorCode } from '@malva/shared/contracts/bank-connections';

/**
 * A bank-connection service refused a request; `code` is the `{ error }` the routes answer. Bank
 * dialog failures are `FintsError`s instead (`fints/fints-session.ts`).
 */
export class BankConnectionServiceError extends Error {
  constructor(
    readonly code: BankConnectionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BankConnectionServiceError';
  }
}
