import type {
  BankAccountLinksRequest,
  BankAccountProposal,
  BankConnection,
  BankConnectionPinRequest,
  BankConnectionSettingsRequest,
  TanMethodOption,
} from '@malva/shared/contracts/bank-connections';
import type { DataSource } from '../config/config';
import type { CredentialCrypto } from '../db/credential-crypto';
import type { AccountRepository } from '../repositories/account';
import type {
  BankConnectionRepository,
  BankConnectionSettingsUpdateResult,
} from '../repositories/bank-connection';
import { applyLinks } from './account-links';
import { buildProposals } from './account-proposals';
import { BankConnectionServiceError } from './bank-connection-error';
import { readBankingInformation } from './banking-information';
import type { StoredBankingInformation } from './banking-information';
import type { SyncService } from './sync-service';
import {
  inUserTransaction,
  lockAccountTables,
  requireUserContext,
  whileBusy,
} from './user-transaction';

export interface ConnectionServiceDeps {
  readonly dataSource: DataSource;
  readonly crypto: CredentialCrypto;
  readonly accounts: Pick<AccountRepository, 'list'>;
  readonly bankConnections: Pick<
    BankConnectionRepository,
    | 'get'
    | 'getBankingInformation'
    | 'updateSettings'
    | 'setPin'
    | 'clearPin'
    | 'unlinkAccounts'
    | 'linkAccount'
    | 'createLinkedAccount'
    | 'lockForUpdate'
    | 'delete'
  >;
  readonly sync: Pick<SyncService, 'whileStopped' | 'whileIdle'>;
}

/** Which connection of which user; the call must run in that user's context. */
export interface ConnectionTarget {
  readonly user: string;
  readonly connectionId: number;
}

/**
 * Managing an existing bank connection without a bank dialog: what the settings dialog reads
 * from the stored BPD/UPD, settings, PIN, links, removal. Every method throws
 * `BankConnectionServiceError` `demo-mode` with the demo data and `not-found` for an unknown
 * connection.
 */
export class ConnectionService {
  constructor(private readonly deps: ConnectionServiceDeps) {}

  /** The TAN methods of the last synchronization (`GET /:id/tan-methods`). */
  async tanMethods(target: ConnectionTarget): Promise<readonly TanMethodOption[]> {
    return (await this.stored(target)).tanMethods;
  }

  /** The bank's accounts with their links and matches (`GET /:id/accounts`). */
  async accountProposals(target: ConnectionTarget): Promise<BankAccountProposal[]> {
    const stored: StoredBankingInformation = await this.stored(target);
    return buildProposals({
      accounts: stored.accounts,
      malvaAccounts: await this.deps.accounts.list(),
      connectionId: target.connectionId,
    });
  }

  /**
   * Stores interval, TAN method and medium while they still are `expected`. A running sync keeps
   * the settings it started with.
   *
   * @throws BankConnectionServiceError `conflict` when `expected` is stale, `pin-required` for
   *   automatic sync without a stored PIN, `unsupported-tan-method` for a method the bank did not
   *   offer or Malva cannot show, or without a required medium.
   */
  async updateSettings(
    target: ConnectionTarget,
    request: BankConnectionSettingsRequest,
  ): Promise<BankConnection> {
    const stored: StoredBankingInformation = await this.stored(target);
    const option: TanMethodOption | undefined = stored.tanMethods.find(
      (candidate: TanMethodOption): boolean => candidate.id === request.next.tan_method,
    );
    if (option === undefined || !option.supported) {
      throw new BankConnectionServiceError(
        'unsupported-tan-method',
        `TAN method ${request.next.tan_method} cannot be used`,
      );
    }
    if (option.media_required && request.next.tan_medium === null) {
      throw new BankConnectionServiceError(
        'unsupported-tan-method',
        `TAN method ${request.next.tan_method} needs a TAN medium`,
      );
    }
    const result: BankConnectionSettingsUpdateResult =
      await this.deps.bankConnections.updateSettings(target.connectionId, request);
    switch (result) {
      case 'updated':
        return this.requireConnection(target.connectionId);
      case 'not-found':
        throw notFound(target.connectionId);
      case 'conflict':
        throw new BankConnectionServiceError('conflict', 'The settings were changed meanwhile');
      case 'pin-required':
        throw new BankConnectionServiceError('pin-required', 'Automatic sync needs a stored PIN');
    }
  }

  /** Stores the PIN encrypted (and lifts a `pin-rejected` pause). */
  async setPin(target: ConnectionTarget, request: BankConnectionPinRequest): Promise<void> {
    await this.requireConnectionOf(target);
    await whileBusy(target.user, () =>
      this.deps.bankConnections.setPin(target.connectionId, this.deps.crypto.encrypt(request.pin)),
    );
  }

  /** Removes the stored PIN; automatic sync goes off with it. A running sync keeps its PIN. */
  async forgetPin(target: ConnectionTarget): Promise<void> {
    await this.requireConnectionOf(target);
    await this.deps.bankConnections.clearPin(target.connectionId);
  }

  /**
   * Replaces the connection's links in one transaction.
   *
   * @throws BankConnectionServiceError `busy` while a sync of the connection runs, and the link
   *   errors of `applyLinks`.
   */
  async updateLinks(target: ConnectionTarget, request: BankAccountLinksRequest): Promise<void> {
    const stored: StoredBankingInformation = await this.stored(target);
    await this.deps.sync.whileIdle(target, () =>
      whileBusy(target.user, () =>
        inUserTransaction(async (): Promise<void> => {
          await lockAccountTables();
          if (!(await this.deps.bankConnections.lockForUpdate(target.connectionId))) {
            throw notFound(target.connectionId);
          }
          await applyLinks(this.deps, {
            connectionId: target.connectionId,
            bankAccounts: stored.accounts,
            links: request.links,
          });
        }),
      ),
    );
  }

  /**
   * Removes the connection with its PIN and sync history; its accounts and transactions stay.
   * A running sync is stopped first (its TAN challenge cancelled, its end awaited).
   */
  async remove(target: ConnectionTarget): Promise<void> {
    await this.requireConnectionOf(target);
    await this.deps.sync.whileStopped(target, () =>
      whileBusy(target.user, () =>
        inUserTransaction(async (): Promise<void> => {
          // `ON DELETE SET NULL` writes `accounts`: take its lock first, like every other writer.
          await lockAccountTables();
          if (!(await this.deps.bankConnections.lockForUpdate(target.connectionId))) {
            throw notFound(target.connectionId);
          }
          await this.deps.bankConnections.delete(target.connectionId);
        }),
      ),
    );
  }

  private async stored(target: ConnectionTarget): Promise<StoredBankingInformation> {
    await this.requireConnectionOf(target);
    return readBankingInformation(
      await this.deps.bankConnections.getBankingInformation(target.connectionId),
    );
  }

  private async requireConnectionOf(target: ConnectionTarget): Promise<BankConnection> {
    if (this.deps.dataSource === 'demo') {
      throw new BankConnectionServiceError('demo-mode', 'The demo data has no bank connections');
    }
    requireUserContext(target.user);
    return this.requireConnection(target.connectionId);
  }

  private async requireConnection(connectionId: number): Promise<BankConnection> {
    const connection: BankConnection | null = await this.deps.bankConnections.get(connectionId);
    if (connection === null) throw notFound(connectionId);
    return connection;
  }
}

function notFound(connectionId: number): BankConnectionServiceError {
  return new BankConnectionServiceError('not-found', `No bank connection ${connectionId}`);
}
