import type { Config } from '../config/config';
import type { DataSourceParts } from '../data-source';
import type { FintsSessionFactory } from '../fints/fints-session';
import { PendingTanRegistry, TAN_TIMEOUT_MS } from '../fints/pending-tan-registry';
import type { Repositories } from '../repositories/repositories';
import { ConnectionService } from './connection-service';
import { SetupService } from './setup-service';
import { SyncService } from './sync-service';

/** The services behind the bank connection routes and the scheduler. */
export interface BankServices {
  readonly setup: SetupService;
  readonly connections: ConnectionService;
  readonly sync: SyncService;
}

export interface BankServicesParams {
  readonly config: Config;
  readonly dataSource: DataSourceParts;
  readonly sessions: FintsSessionFactory;
}

/** One instance per process: setups, running syncs and pending TANs live in its memory. */
export function createBankServices(params: BankServicesParams): BankServices {
  const { dataSource, sessions } = params;
  const repositories: Repositories = dataSource.repositories;
  // One registry for setup and sync: both ask for TANs through it. In memory only.
  const registry: PendingTanRegistry = new PendingTanRegistry(TAN_TIMEOUT_MS);
  const shared: {
    dataSource: Config['DATA_SOURCE'];
    crypto: DataSourceParts['crypto'];
    bankConnections: Repositories['bankConnections'];
  } = {
    dataSource: params.config.DATA_SOURCE,
    crypto: dataSource.crypto,
    bankConnections: repositories.bankConnections,
  };
  const sync: SyncService = new SyncService({
    ...shared,
    sessions,
    registry,
    syncRuns: repositories.syncRuns,
    now: (): Date => new Date(),
  });
  return {
    sync,
    setup: new SetupService({
      ...shared,
      sessions,
      registry,
      accounts: repositories.accounts,
      sync,
    }),
    connections: new ConnectionService({ ...shared, accounts: repositories.accounts, sync }),
  };
}
