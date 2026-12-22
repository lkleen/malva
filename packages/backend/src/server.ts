import compression from 'compression';
import cors from 'cors';
import express from 'express';
import type { Express, NextFunction, Request, Response, Router } from 'express';
import type { Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadBankDirectory } from './banks/bank-directory';
import { ConnectionService } from './bank-connections/connection-service';
import { SetupService } from './bank-connections/setup-service';
import { startSyncScheduler } from './bank-connections/scheduler';
import type { SyncScheduler } from './bank-connections/scheduler';
import { SyncService } from './bank-connections/sync-service';
import { loadConfig } from './config/config';
import type { Config } from './config/config';
import { createDataSource } from './data-source';
import type { DataSourceParts } from './data-source';
import { demoDataFilePath } from './demo/demo-dataset';
import { createLibFintsSessionFactory, fintsProductVersion } from './fints/lib-fints-session';
import type { FintsSessionFactory } from './fints/fints-session';
import { PendingTanRegistry, TAN_TIMEOUT_MS } from './fints/pending-tan-registry';
import { resolveFintsProductId } from './fints/product-id';
import type { FintsProductId } from './fints/product-id';
import { logger } from './logging/logger';
import { createAuthMiddleware } from './middleware/auth';
import { createTraceMiddleware } from './middleware/trace';
import { createUserDbMiddleware } from './middleware/user-db';
import type { UserDatabases } from './db/user-databases';
import { MysqlHibiscusReader } from './import/hibiscus-reader';
import { ImportService } from './import/import-service';
import type { AppUserRepository } from './repositories/app-user';
import type { Repositories } from './repositories/repositories';
import { createAccountsRouter } from './routes/accounts';
import { createBankConnectionsRouter } from './routes/bank-connections';
import { createBanksRouter } from './routes/banks';
import { createCategoriesRouter } from './routes/categories';
import { createImportRouter } from './routes/import';
import { createMeRouter } from './routes/me';
import { createSettingsRouter } from './routes/settings';
import { createStatementRouter } from './routes/statements';
import { parseCamt } from './statements/camt-parser';
import { StatementService } from './statements/statement-service';
import { createTaxSectionsRouter } from './routes/tax-sections';
import { createTaxTagsRouter } from './routes/tax-tags';
import { createTransactionsRouter } from './routes/transactions';
import { createUserDatabaseRouter } from './routes/user-database';

/** Malva's major.minor as the FinTS product version, from the backend's own `package.json`. */
function readProductVersion(): string {
  const path: string = join(__dirname, '..', 'package.json');
  const pkg: { version?: unknown } = JSON.parse(readFileSync(path, 'utf8')) as {
    version?: unknown;
  };
  if (typeof pkg.version !== 'string') throw new Error(`${path} has no version`);
  return fintsProductVersion(pkg.version);
}

async function main(): Promise<void> {
  const config: Config = loadConfig();
  // Resolved at startup so a corrupt embedded ID fails here. Only its source is logged, never the
  // ID. The FinTS sessions take it from here; `null` means no FinTS sync.
  const fintsProductId: FintsProductId | null = resolveFintsProductId({
    fromEnvironment: config.FINTS_PRODUCT_ID,
    embeddedDir: join(__dirname, 'fints'),
  });
  logger.info(
    `FinTS product ID: ${fintsProductId === null ? 'none (FinTS sync unavailable)' : `from the ${fintsProductId.source}`}`,
  );
  // The only place the data sources differ; everything below is the same for all three.
  const dataSource: DataSourceParts = await createDataSource({
    config,
    demoDataPath: demoDataFilePath(),
  });
  const repositories: Repositories = dataSource.repositories;
  const databases: UserDatabases = dataSource.databases;
  const appUsers: AppUserRepository = repositories.appUsers;

  // One registry for setup and sync: both ask for TANs through it. In memory only.
  const registry: PendingTanRegistry = new PendingTanRegistry(TAN_TIMEOUT_MS);
  const sessions: FintsSessionFactory = createLibFintsSessionFactory({
    productId: fintsProductId === null ? null : fintsProductId.value,
    productVersion: readProductVersion(),
  });
  const sync: SyncService = new SyncService({
    dataSource: config.DATA_SOURCE,
    sessions,
    registry,
    crypto: dataSource.crypto,
    bankConnections: repositories.bankConnections,
    syncRuns: repositories.syncRuns,
    now: (): Date => new Date(),
  });
  const setup: SetupService = new SetupService({
    dataSource: config.DATA_SOURCE,
    sessions,
    registry,
    crypto: dataSource.crypto,
    accounts: repositories.accounts,
    bankConnections: repositories.bankConnections,
    sync,
  });
  const connections: ConnectionService = new ConnectionService({
    dataSource: config.DATA_SOURCE,
    crypto: dataSource.crypto,
    accounts: repositories.accounts,
    bankConnections: repositories.bankConnections,
    sync,
  });

  const app: Express = express();

  // The proxy in front of this app is the real access control, not CORS — see
  // docs/architecture.md#authentication. Allowing all origins here is fine.
  // gzip every response the client accepts it for — mostly for `GET /api/transactions`, which
  // is several MB of JSON uncompressed. Registered first so it wraps every route below.
  // The trace middleware comes first so every request, including compressed ones, is traced.
  app.use(createTraceMiddleware());
  app.use(compression());
  app.use(cors());
  // `limit`: the default 100kb would reject `POST /api/transactions/assign-category` well below
  // its 10,000-row cap (each row carries its expected comment); 10mb covers that with ordinary
  // comments.
  app.use(express.json({ limit: '10mb' }));

  const requireAuth: ReturnType<typeof createAuthMiddleware> = createAuthMiddleware(config);

  // Every /api/* route — including /api/me — sits behind the forward-auth gate. There is no
  // unauthenticated route in this app.
  const api: Router = express.Router();
  api.use(requireAuth);
  // The bank directory needs no user database.
  api.use(
    '/banks',
    createBanksRouter({ dataSource: config.DATA_SOURCE, directory: loadBankDirectory() }),
  );
  // Every route below runs in the user's context, on the user's own database.
  api.use(createUserDbMiddleware(databases));
  api.use('/me', createMeRouter({ databases, dataSource: config.DATA_SOURCE }));
  api.use(
    '/user/database',
    createUserDatabaseRouter({
      databases,
      appUsers,
      crypto: dataSource.crypto,
      allowedHosts: dataSource.allowedDbHosts,
      test: dataSource.testDatabase,
      dataSource: config.DATA_SOURCE,
    }),
  );
  api.use('/accounts', createAccountsRouter(repositories));
  api.use(
    '/bank-connections',
    createBankConnectionsRouter({
      dataSource: config.DATA_SOURCE,
      bankConnections: repositories.bankConnections,
      syncRuns: repositories.syncRuns,
      setup,
      connections,
      sync,
    }),
  );
  api.use('/transactions', createTransactionsRouter(repositories));
  api.use('/categories', createCategoriesRouter(repositories));
  api.use('/settings', createSettingsRouter(repositories));
  api.use('/tax-sections', createTaxSectionsRouter(repositories));
  api.use('/tax-tags', createTaxTagsRouter(repositories));
  // Before `/import`, so `/import/camt` is not swallowed by it.
  api.use(
    '/import/camt',
    createStatementRouter({
      statements: new StatementService({ dataSource: config.DATA_SOURCE, parse: parseCamt }),
    }),
  );
  api.use(
    '/import',
    createImportRouter({
      imports: new ImportService({
        dataSource: config.DATA_SOURCE,
        allowedHosts: dataSource.allowedDbHosts,
        reader: new MysqlHibiscusReader(),
      }),
    }),
  );
  app.use('/api', api);

  // A path under /api that didn't match any route above is a real 404 — it must not fall
  // through to the SPA catch-all below, which would wrongly return index.html for it.
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not Found' });
  });

  // Serve the built frontend. Only present in the production Docker image (the Dockerfile
  // copies packages/frontend's `dist/frontend/browser` to `./public` next to this compiled
  // `dist/server.js`); absent in local dev, where the Angular dev server serves the frontend
  // instead — this block is then simply a no-op.
  const publicDir: string = join(__dirname, '..', 'public');
  if (existsSync(publicDir)) {
    app.use(express.static(publicDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(join(publicDir, 'index.html'));
    });
  }

  // Single top-level error handler: every route hands unexpected errors to `next(err)` (via
  // `.catch(next)` on its repository call) instead of handling them mid-stack, and they all
  // land here. Express only recognizes an error-handling middleware by its arity — it must
  // declare exactly 4 parameters, even though the last one is never called — so both rules
  // below are disabled for this one declaration rather than worked around.
  // eslint-disable-next-line @typescript-eslint/max-params, @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    // A body that is not valid JSON: body-parser's error carries the raw body (a PIN on the
    // bank-connection routes), so answer without logging the error itself.
    if (isBodyParserError(err)) {
      logger.info(`Rejected a request body: ${err.type}`);
      res.status(err.status).json({ error: 'invalid' });
      return;
    }
    // Logged once, with its stack, on the request's completion line (middleware/trace.ts).
    res.err = err instanceof Error ? err : new Error(String(err));
    res.status(500).json({ error: 'Internal Server Error' });
  });

  const scheduler: SyncScheduler | null = startSyncScheduler({
    dataSource: config.DATA_SOURCE,
    fintsAvailable: fintsProductId !== null,
    deps: {
      users: databases,
      bankConnections: repositories.bankConnections,
      syncRuns: repositories.syncRuns,
      sync,
      now: (): Date => new Date(),
    },
  });

  const server: Server = app.listen(config.PORT, () => {
    logger.info(`Listening on port ${config.PORT}`);
  });

  // Graceful stop: no new requests.
  const shutdown = (signal: NodeJS.Signals): void => {
    logger.info(`${signal} received, shutting down`);
    scheduler?.stop();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

interface BodyParserError {
  readonly type: string;
  readonly status: number;
}

function isBodyParserError(err: unknown): err is BodyParserError {
  if (typeof err !== 'object' || err === null) return false;
  const candidate: Partial<BodyParserError> = err as Partial<BodyParserError>;
  return (
    typeof candidate.type === 'string' &&
    candidate.type.startsWith('entity.') &&
    typeof candidate.status === 'number'
  );
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Fatal startup error');
  process.exit(1);
});
