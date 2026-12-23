/** A bank whose FinTS PIN/TAN server address Malva knows. */
export interface KnownBankServer {
  /** BLZ, 8 digits. */
  readonly bank_code: string;
  /** `https://…` FinTS PIN/TAN address. */
  readonly server_url: string;
}

/**
 * The FinTS PIN/TAN server addresses Malva suggests in the bank search. Hand-maintained: the
 * Bundesbank list has no addresses, and a bank missing here is not an error, the user enters the
 * address themselves. Users can extend this list by pull request: add the BLZ of the bank's head
 * office and the address from the bank's FinTS documentation (it must be `https://`).
 */
export const KNOWN_BANK_SERVERS: readonly KnownBankServer[] = [
  { bank_code: '20041111', server_url: 'https://fints.comdirect.de/fints' },
  { bank_code: '20041133', server_url: 'https://fints.comdirect.de/fints' },
  { bank_code: '20041144', server_url: 'https://fints.comdirect.de/fints' },
  { bank_code: '20041155', server_url: 'https://fints.comdirect.de/fints' },
  { bank_code: '20041166', server_url: 'https://fints.comdirect.de/fints' },
  { bank_code: '20041177', server_url: 'https://fints.comdirect.de/fints' },
  { bank_code: '20041188', server_url: 'https://fints.comdirect.de/fints' },
  { bank_code: '20041199', server_url: 'https://fints.comdirect.de/fints' },
  // Consorsbank, and the former DAB Bank it runs.
  { bank_code: '70120400', server_url: 'https://brokerage-hbci.consorsbank.de/hbci' },
  { bank_code: '76030080', server_url: 'https://brokerage-hbci.consorsbank.de/hbci' },
];
