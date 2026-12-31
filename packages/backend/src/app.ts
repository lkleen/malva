import compression from 'compression';
import cors from 'cors';
import express from 'express';
import type { Express, Request, RequestHandler, Response, Router } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from 'pino';
import { loadBankDirectory } from './banks/bank-directory';
import type { AboutProvider } from './about/build-info';
import type { BankServices } from './bank-connections/create-bank-services';
import type { Config } from './config/config';
import type { DataSourceParts } from './data-source';
import {
  createErrorHandler,
  createRequestLogger,
  createTraceMiddleware,
  TRACEPARENT_HEADER,
} from './logging/http-logging';
import { getLogger } from './logging/logger';
import { createAuthMiddleware } from './middleware/auth';
import {
  createAccessMiddleware,
  createAccessResolver,
  requireReadWriteRole,
  requireRole,
} from './middleware/access';
import type { AccessResolver } from './middleware/access';
import { createFinanceDbMiddleware } from './middleware/finance-db';
import { createHideUsernamesMiddleware } from './middleware/hide-usernames';
import type { FinanceDatabase } from './db/finance-database';
import { MysqlHibiscusReader } from './import/hibiscus-reader';
import { ImportService } from './import/import-service';
import type { Repositories } from './repositories/repositories';
import { createAboutRouter } from './routes/about';
import { createAccessRequestRouter } from './routes/access-request';
import { createAccountsRouter } from './routes/accounts';
import { createBankConnectionsRouter } from './routes/bank-connections';
import { createBanksRouter } from './routes/banks';
import { createCategoriesRouter } from './routes/categories';
import { createDatabaseRouter } from './routes/database';
import { createImportRouter } from './routes/import';
import { createMeRouter } from './routes/me';
import { createSettingsRouter } from './routes/settings';
import { createStatementRouter } from './routes/statements';
import { parseCamt } from './statements/camt-parser';
import { StatementService } from './statements/statement-service';
import { createTaxSectionsRouter } from './routes/tax-sections';
import { createTaxTagsRouter } from './routes/tax-tags';
import { createTransactionsRouter } from './routes/transactions';
import { createUsersRouter } from './routes/users';

export interface AppParams {
  readonly config: Config;
  readonly dataSource: DataSourceParts;
  readonly bankServices: BankServices;
  /** Answers `GET /api/about`. */
  readonly about: AboutProvider;
  /** The built frontend; served only when the directory exists. */
  readonly publicDir: string;
}

/** Builds the Express app: middleware, API routes, static frontend, error handler. */
export function createApp(params: AppParams): Express {
  const { config, dataSource, bankServices, about, publicDir } = params;
  const repositories: Repositories = dataSource.repositories;
  const financeDatabase: FinanceDatabase = dataSource.financeDatabase;
  const logger: Logger = getLogger();

  const app: Express = express();
  // Express prints an error it handles itself (`next(err)` after the headers were sent) with
  // `console.error`, unless its env is `test`. Those errors are in our log already, redacted.
  app.set('env', 'test');

  // First, so every response has a trace id: also a refused, malformed or unknown request.
  app.use(createTraceMiddleware(logger));
  app.use(createHideUsernamesMiddleware());
  app.use(createRequestLogger(logger));

  // The proxy in front of this app is the real access control, not CORS — see
  // docs/architecture.md#authentication. Allowing all origins here is fine.
  // gzip every response the client accepts it for — mostly for `GET /api/transactions`, which
  // is several MB of JSON uncompressed. Registered before the routes so it wraps all of them.
  app.use(compression());
  app.use(cors({ exposedHeaders: [TRACEPARENT_HEADER] }));

  const requireAuth: RequestHandler = createAuthMiddleware(config);

  // Every /api/* route — including /api/me — sits behind the forward-auth gate. There is no
  // unauthenticated route in this app.
  const api: Router = express.Router();
  api.use(requireAuth);
  // The user's role, looked up anew on every request.
  const resolveAccess: AccessResolver = createAccessResolver({
    config,
    appUsers: repositories.appUsers,
    databaseConnection: repositories.databaseConnection,
  });
  api.use(createAccessMiddleware(resolveAccess));

  // For everyone who is signed in, also without a role. None of them reads a body.
  api.use('/me', createMeRouter({ financeDatabase, dataSource: config.DATA_SOURCE }));
  api.use(
    '/access-request',
    createAccessRequestRouter({
      appUsers: repositories.appUsers,
      dataSource: config.DATA_SOURCE,
    }),
  );
  api.use('/about', createAboutRouter(about));

  // Everything below needs a role. Each router is mounted with its own minimum on top; the table of
  // all routes in `app.spec.ts` fails for a route that is missing there.
  api.use(requireRole('viewer'));
  // After the role check, so nobody else's body is read.
  // `limit`: the default 100kb would reject `POST /api/transactions/assign-category` well below
  // its 10,000-row cap (each row carries its expected comment); 10mb covers that with ordinary
  // comments.
  api.use(express.json({ limit: '10mb' }));

  // These work without a finance database.
  api.use(
    '/database',
    requireRole('owner'),
    createDatabaseRouter({
      financeDatabase,
      databaseConnection: repositories.databaseConnection,
      resolveAccess,
      crypto: dataSource.crypto,
      allowedHosts: dataSource.allowedDbHosts,
      test: dataSource.testDatabase,
      dataSource: config.DATA_SOURCE,
    }),
  );
  api.use(
    '/users',
    requireRole('owner'),
    createUsersRouter({ appUsers: repositories.appUsers, dataSource: config.DATA_SOURCE }),
  );
  // Only the wizard that adds a bank connection searches the bank directory.
  api.use(
    '/banks',
    requireRole('owner'),
    createBanksRouter({ dataSource: config.DATA_SOURCE, directory: loadBankDirectory() }),
  );

  // Every route below runs on the finance database, in the user's context.
  api.use(createFinanceDbMiddleware(financeDatabase));
  api.use(
    '/accounts',
    requireReadWriteRole({ read: 'viewer', write: 'editor' }),
    createAccountsRouter(repositories),
  );
  api.use(
    '/transactions',
    requireReadWriteRole({ read: 'viewer', write: 'editor' }),
    createTransactionsRouter(repositories),
  );
  api.use(
    '/categories',
    requireReadWriteRole({ read: 'viewer', write: 'editor' }),
    createCategoriesRouter(repositories),
  );
  api.use(
    '/tax-sections',
    requireReadWriteRole({ read: 'viewer', write: 'editor' }),
    createTaxSectionsRouter(repositories),
  );
  api.use(
    '/tax-tags',
    requireReadWriteRole({ read: 'viewer', write: 'owner' }),
    createTaxTagsRouter(repositories),
  );
  // Each user's own settings.
  api.use(
    '/settings',
    requireReadWriteRole({ read: 'viewer', write: 'viewer' }),
    createSettingsRouter(repositories),
  );
  // Sets the role on every route itself.
  api.use(
    '/bank-connections',
    createBankConnectionsRouter({
      dataSource: config.DATA_SOURCE,
      bankConnections: repositories.bankConnections,
      syncRuns: repositories.syncRuns,
      ...bankServices,
    }),
  );
  // Before `/import`, so `/import/camt` is not swallowed by it.
  api.use(
    '/import/camt',
    requireReadWriteRole({ read: 'owner', write: 'owner' }),
    createStatementRouter({
      statements: new StatementService({ dataSource: config.DATA_SOURCE, parse: parseCamt }),
    }),
  );
  api.use(
    '/import',
    requireReadWriteRole({ read: 'owner', write: 'owner' }),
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
  // copies packages/frontend's `dist/frontend/browser` to `./public` next to the compiled
  // `dist/`); absent in local dev, where the Angular dev server serves the frontend instead —
  // this block is then simply a no-op.
  if (existsSync(publicDir)) {
    app.use(express.static(publicDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(join(publicDir, 'index.html'));
    });
  }

  app.use(createErrorHandler());

  return app;
}
