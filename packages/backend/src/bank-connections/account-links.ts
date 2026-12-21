import type { AccountRow } from '@malva/shared/contracts/accounts';
import type { BankAccountLinkRequest } from '@malva/shared/contracts/bank-connections';
import type { FintsBankAccount } from '../fints/fints-session';
import type { AccountRepository } from '../repositories/account';
import type { BankConnectionRepository } from '../repositories/bank-connection';
import { bankAccountKey, dedupeBankAccounts } from './account-proposals';
import { BankConnectionServiceError } from './bank-connection-error';

export interface ApplyLinksDeps {
  readonly accounts: Pick<AccountRepository, 'list'>;
  readonly bankConnections: Pick<
    BankConnectionRepository,
    'unlinkAccounts' | 'linkAccount' | 'createLinkedAccount'
  >;
}

export interface ApplyLinksParams {
  readonly connectionId: number;
  /** The bank's accounts of the login (from the setup or the stored banking information). */
  readonly bankAccounts: readonly FintsBankAccount[];
  /** The complete new set; bank accounts without a link stay unlinked. */
  readonly links: readonly BankAccountLinkRequest[];
}

/** One validated link to write. */
type PlannedLink =
  | { readonly kind: 'existing'; readonly account: FintsBankAccount; readonly accountId: number }
  | {
      readonly kind: 'new';
      readonly account: FintsBankAccount;
      readonly label: string | null;
      readonly type: AccountRow['type'];
    };

/**
 * Checks `params.links` against the bank's accounts and Malva's accounts, then replaces the
 * connection's links: every account is unlinked, then the links are written and new accounts
 * created. Must run inside a transaction that holds the account table lock (`lockAccountTables`),
 * so nobody links or creates accounts between the checks and the writes.
 *
 * @throws BankConnectionServiceError `not-found` for an unknown key or account id, `conflict` for
 *   a key or account named twice or an account linked to another connection.
 */
export async function applyLinks(deps: ApplyLinksDeps, params: ApplyLinksParams): Promise<void> {
  const planned: PlannedLink[] = planLinks(params, await deps.accounts.list());
  await deps.bankConnections.unlinkAccounts(params.connectionId);
  for (const link of planned) {
    const bankAccountNumber: string = link.account.accountNumber;
    const bankSubaccount: string | null = link.account.subaccount;
    if (link.kind === 'existing') {
      await deps.bankConnections.linkAccount({
        connectionId: params.connectionId,
        accountId: link.accountId,
        bankAccountNumber,
        bankSubaccount,
      });
      continue;
    }
    await deps.bankConnections.createLinkedAccount({
      connectionId: params.connectionId,
      holderName: link.account.holderName,
      label: link.label ?? link.account.name,
      accountNumber: link.account.accountNumber,
      iban: link.account.iban,
      bic: link.account.bic,
      currency: link.account.currency,
      type: link.type,
      bankAccountNumber,
      bankSubaccount,
    });
  }
}

function planLinks(params: ApplyLinksParams, malvaAccounts: readonly AccountRow[]): PlannedLink[] {
  const byKey: Map<string, FintsBankAccount> = new Map<string, FintsBankAccount>(
    dedupeBankAccounts(params.bankAccounts).map(
      (account: FintsBankAccount): [string, FintsBankAccount] => [bankAccountKey(account), account],
    ),
  );
  const keys: Set<string> = new Set<string>();
  const accountIds: Set<number> = new Set<number>();
  const planned: PlannedLink[] = [];
  for (const link of params.links) {
    const account: FintsBankAccount | undefined = byKey.get(link.key);
    if (account === undefined) {
      throw new BankConnectionServiceError('not-found', `The bank reported no account ${link.key}`);
    }
    if (keys.has(link.key)) {
      throw new BankConnectionServiceError('conflict', `The account ${link.key} is linked twice`);
    }
    keys.add(link.key);
    const target: BankAccountLinkRequest['target'] = link.target;
    if (target.kind === 'skip') continue;
    if (target.kind === 'new') {
      planned.push({ kind: 'new', account, label: target.label, type: target.type });
      continue;
    }
    const row: AccountRow | undefined = malvaAccounts.find(
      (candidate: AccountRow): boolean => candidate.id === target.account_id,
    );
    if (row === undefined) {
      throw new BankConnectionServiceError('not-found', `No account ${target.account_id}`);
    }
    if (row.bank_connection_id !== null && row.bank_connection_id !== params.connectionId) {
      throw new BankConnectionServiceError(
        'conflict',
        `Account ${row.id} is linked to another bank connection`,
      );
    }
    if (accountIds.has(row.id)) {
      throw new BankConnectionServiceError('conflict', `Account ${row.id} is linked twice`);
    }
    accountIds.add(row.id);
    planned.push({ kind: 'existing', account, accountId: row.id });
  }
  return planned;
}
