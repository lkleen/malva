import type { Express } from 'express';
import type { Server } from 'node:http';
import { join } from 'node:path';
import type { Logger } from 'pino';
import { createApp } from './app';
import { createAboutProvider, readAppVersion } from './about/build-info';
import type { AboutProvider } from './about/build-info';
import { createBankServices } from './bank-connections/create-bank-services';
import type { BankServices } from './bank-connections/create-bank-services';
import { startSyncScheduler } from './bank-connections/scheduler';
import type { SyncScheduler } from './bank-connections/scheduler';
import { loadConfig } from './config/config';
import type { Config } from './config/config';
import { createDataSource } from './data-source';
import type { DataSourceParts } from './data-source';
import { demoDataFilePath } from './demo/demo-dataset';
import { createLibFintsSessionFactory, fintsProductVersion } from './fints/lib-fints-session';
import { resolveFintsProductId } from './fints/product-id';
import type { FintsProductId } from './fints/product-id';
import { createLogger, installLogger } from './logging/logger';
import { installIpv4Fallback } from './network/ipv4-fallback';

/**
 * How long an idle connection stays open. Longer than the proxy in front keeps it (Caddy: 2 minutes,
 * the longest of the common ones), so that the proxy closes it first. With Node's default of 5
 * seconds, a request could reach a connection that was just being closed and fail.
 */
const KEEP_ALIVE_TIMEOUT_MS: number = 130_000;

/** Malva's major.minor as the FinTS product version, from the backend's own `package.json`. */
function readProductVersion(): string {
  return fintsProductVersion(readAppVersion(join(__dirname, '..', 'package.json')));
}

async function start(config: Config, logger: Logger): Promise<void> {
  installIpv4Fallback();
  // Resolved at startup so a corrupt embedded ID fails here. Only its source is logged, never the
  // ID. The FinTS sessions take it from here; `null` means no FinTS sync.
  const fintsProductId: FintsProductId | null = resolveFintsProductId({
    fromEnvironment: config.FINTS_PRODUCT_ID,
    embeddedDir: join(__dirname, 'fints'),
  });
  logger.info(
    { source: fintsProductId?.source ?? 'none', fintsSync: fintsProductId !== null },
    'FinTS product ID resolved',
  );
  // The only place the data sources differ; everything below is the same for all three.
  const dataSource: DataSourceParts = await createDataSource({
    config,
    demoDataPath: demoDataFilePath(),
  });
  const bankServices: BankServices = createBankServices({
    config,
    dataSource,
    sessions: createLibFintsSessionFactory({
      productId: fintsProductId?.value ?? null,
      productVersion: readProductVersion(),
    }),
  });
  // Reads the embedded build info now, so a malformed file fails here.
  const about: AboutProvider = createAboutProvider({
    version: readAppVersion(join(__dirname, '..', 'package.json')),
    distDir: __dirname,
  });
  const app: Express = createApp({
    config,
    dataSource,
    bankServices,
    about,
    publicDir: join(__dirname, '..', 'public'),
  });

  const scheduler: SyncScheduler | null = startSyncScheduler({
    dataSource: config.DATA_SOURCE,
    fintsAvailable: fintsProductId !== null,
    deps: {
      database: dataSource.financeDatabase,
      bankConnections: dataSource.repositories.bankConnections,
      syncRuns: dataSource.repositories.syncRuns,
      sync: bankServices.sync,
      now: (): Date => new Date(),
    },
  });

  const server: Server = app.listen(config.PORT, (): void => {
    logger.info({ port: config.PORT }, 'Server listening');
  });
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

  // Graceful stop: no new requests.
  const shutdown = (signal: NodeJS.Signals): void => {
    logger.info({ signal }, 'Shutting down');
    scheduler?.stop();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

async function main(): Promise<void> {
  const config: Config = loadConfig();
  const logger: Logger = createLogger(config.LOG_LEVEL);
  installLogger(logger);

  // Also a port in use and unhandled rejections. Without this, Node prints the whole error object
  // to stderr, and a database error holds row values.
  process.on('uncaughtException', (err: Error): void => {
    logger.fatal({ err }, 'Uncaught exception');
    process.exit(1);
  });

  try {
    await start(config, logger);
  } catch (err: unknown) {
    logger.fatal({ err }, 'Startup failed');
    process.exit(1);
  }
}

main().catch((err: unknown): void => {
  // Only reached when there is no logger yet: the configuration is invalid.
  // eslint-disable-next-line no-console
  console.error('[malva-backend] Fatal startup error:', err);
  process.exit(1);
});
