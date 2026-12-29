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
import { createUserDbMiddleware } from './middleware/user-db';
import type { UserDatabases } from './db/user-databases';
import { MysqlHibiscusReader } from './import/hibiscus-reader';
import { ImportService } from './import/import-service';
import type { AppUserRepository } from './repositories/app-user';
import type { Repositories } from './repositories/repositories';
import { createAboutRouter } from './routes/about';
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
  const databases: UserDatabases = dataSource.databases;
  const appUsers: AppUserRepository = repositories.appUsers;
  const logger: Logger = getLogger();

  const app: Express = express();
  // Express prints an error it handles itself (`next(err)` after the headers were sent) with
  // `console.error`, unless its env is `test`. Those errors are in our log already, redacted.
  app.set('env', 'test');

  // First, so every response has a trace id: also a refused, malformed or unknown request.
  app.use(createTraceMiddleware(logger));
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
  // After the gate, so nobody else's body is read.
  // `limit`: the default 100kb would reject `POST /api/transactions/assign-category` well below
  // its 10,000-row cap (each row carries its expected comment); 10mb covers that with ordinary
  // comments.
  api.use(express.json({ limit: '10mb' }));
  // The bank directory needs no user database.
  api.use(
    '/banks',
    createBanksRouter({ dataSource: config.DATA_SOURCE, directory: loadBankDirectory() }),
  );
  // Also without a user database: it says which Malva runs, for anyone signed in.
  api.use('/about', createAboutRouter(about));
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
      ...bankServices,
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
