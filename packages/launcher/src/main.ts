import { randomBytes } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { defaultAppDir, parseArgs, USAGE, type LauncherArgs, type LauncherMode } from './args';
import { startBackend, waitForPort } from './backend-process';
import { loadOrCreateCredentialsKey } from './credentials-key';
import { buildBackendEnv } from './env';
import { LOG_DIR_NAME, LogFiles } from './log-files';
import { openBrowser } from './open-browser';
import { findFreePort, listenOnFreePort } from './ports';
import { Prompter, promptMode } from './prompts';
import { createProxy } from './proxy';

const BACKEND_START_TIMEOUT_MS: number = 30_000;

async function main(): Promise<void> {
  const args: LauncherArgs = parseArgs(process.argv.slice(2), defaultAppDir(__dirname));
  if (args.help) {
    process.stdout.write(USAGE);
    return;
  }

  let mode: LauncherMode | undefined = args.mode;
  const prompter: Prompter = new Prompter();
  try {
    mode ??= await promptMode(prompter, args.dataDir);
  } finally {
    prompter.close();
  }

  const proxySecret: string = randomBytes(32).toString('hex');
  const credentialsKey: string | undefined =
    mode === 'local' ? loadOrCreateCredentialsKey(args.dataDir) : undefined;
  const backendPort: number = await findFreePort();
  const logDir: string = join(args.dataDir, LOG_DIR_NAME);
  const logFiles: LogFiles = new LogFiles({ dir: logDir, now: () => new Date() });

  const running: { proxy?: Server; backend?: ChildProcess } = {};
  let stopping: boolean = false;
  const shutdown = (code: number): void => {
    if (stopping) return;
    stopping = true;
    running.proxy?.close();
    running.proxy?.closeAllConnections();
    if (running.backend && running.backend.exitCode === null) running.backend.kill('SIGTERM');
    process.exitCode = code;
    setTimeout(() => process.exit(code), 500).unref();
  };
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  running.backend = startBackend({
    appDir: args.appDir,
    env: buildBackendEnv(
      { mode, dataDir: args.dataDir, backendPort, proxySecret, credentialsKey },
      process.env,
    ),
    logFiles,
    onExit: (code: number) => {
      if (!stopping) process.stderr.write(`Backend exited with code ${code}\n`);
      shutdown(code);
    },
  });
  let port: number;
  try {
    await waitForPort({ port: backendPort, timeoutMs: BACKEND_START_TIMEOUT_MS, intervalMs: 200 });
    running.proxy = createProxy({ backendPort, secret: proxySecret });
    port = await listenOnFreePort(running.proxy, args.port);
  } catch (error) {
    shutdown(1);
    throw error;
  }
  const url: string = `http://127.0.0.1:${port}/`;
  const modeLabel: string = mode === 'demo' ? 'demo data' : `local database in ${args.dataDir}`;
  process.stdout.write(
    `\nMalva (${modeLabel}) is running at ${url}\n` +
      `Backend logs: ${logDir}\n` +
      'Press Ctrl+C to stop.\n\n',
  );
  if (args.open) openBrowser(url);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
