import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { LogFiles } from './log-files';

export interface StartBackendParams {
  appDir: string;
  env: Record<string, string>;
  logFiles: LogFiles;
  onExit: (code: number) => void;
}

interface PipeParams {
  stream: NodeJS.ReadableStream;
  target: NodeJS.WriteStream;
  logFiles: LogFiles;
}

function pipeWithPrefix(params: PipeParams): void {
  createInterface({ input: params.stream }).on('line', (line: string) => {
    params.logFiles.write(line);
    params.target.write(`[backend] ${line}\n`);
  });
}

export function startBackend(params: StartBackendParams): ChildProcess {
  const script: string = join(params.appDir, 'dist', 'server.js');
  if (!existsSync(script)) {
    throw new Error(`Backend not found at ${script}. Use --app-dir <dir> to point at the app.`);
  }
  const child: ChildProcess = spawn(process.execPath, [script], {
    cwd: params.appDir,
    env: params.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!child.stdout || !child.stderr) throw new Error('Backend output streams are unavailable');
  pipeWithPrefix({ stream: child.stdout, target: process.stdout, logFiles: params.logFiles });
  pipeWithPrefix({ stream: child.stderr, target: process.stderr, logFiles: params.logFiles });
  child.on('error', (error: Error) => {
    process.stderr.write(`Failed to start backend: ${error.message}\n`);
    params.onExit(1);
  });
  child.on('exit', (code: number | null) => params.onExit(code ?? 1));
  return child;
}

function canConnect(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket: Socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

export interface WaitForPortParams {
  port: number;
  timeoutMs: number;
  intervalMs: number;
}

export async function waitForPort(params: WaitForPortParams): Promise<void> {
  const deadline: number = Date.now() + params.timeoutMs;
  while (Date.now() < deadline) {
    if (await canConnect(params.port)) return;
    await new Promise<void>((resolve) => setTimeout(resolve, params.intervalMs));
  }
  throw new Error(
    `Backend did not accept connections on port ${params.port} within ${params.timeoutMs / 1000} s. ` +
      'Check the [backend] output above (database reachable? credentials correct?).',
  );
}
