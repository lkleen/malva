---
name: pino
description: pino 10 structured logging in Node backends (Express or NestJS) — one shared root logger, pino-http request logging, pino-pretty for local output, redaction of secrets and request bodies, ISO timestamps and text levels, trace id propagation via AsyncLocalStorage and mixin, child loggers for jobs, and capturing logs in Vitest tests. Use whenever creating or changing the logger, request logging, redaction, log levels in code, trace id handling, or tests that capture logs.
license: Apache-2.0
---

# Pino

Adapted from terminal-skills `pino` v1.1.0 (https://github.com/TerminalSkills/skills/tree/main/skills/pino), Apache-2.0; modified for claude-config.

Rules for pino 10.x in Node backends. `core.md` (strict typing, error handling, env vars) applies on
top. Level choice, the trace id contract, what never to log and retention live in the `logging`
skill — this skill only shows how to implement them with pino. Pino writes one JSON object per
line; formatting, pretty-printing and shipping happen outside the process.

## 1. Install

```bash
pnpm add pino pino-http
pnpm add -D pino-pretty
```

No new logging library besides these (`core.md`, Stack constraints). In NestJS use the same root
logger below, wired in `main.ts`; do not add `nestjs-pino` without asking the user.

## 2. One shared root logger

```typescript
// logging/logger.ts
import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import { getTraceId } from './trace-context';

export interface LoggerParams {
  level: pino.Level | 'silent'; // from the validated config, never process.env here
  service: string;
}

export function createLogger(params: LoggerParams, destination?: DestinationStream): Logger {
  const options: LoggerOptions = {
    level: params.level,
    base: { service: params.service },
    timestamp: pino.stdTimeFunctions.isoTime, // ISO-8601, required by the `logging` skill
    formatters: { level: (label: string) => ({ level: label }) }, // "info", not 30
    // Skip when the logger is a child already bound to a trace id (e.g. pino-http's request
    // logger with `customProps`), so a line never carries `traceId` twice.
    mixin: (_merge: object, _level: number, self: Logger): { traceId?: string } => {
      const traceId: string | undefined = getTraceId();
      return traceId === undefined || 'traceId' in self.bindings() ? {} : { traceId };
    },
    redact: {
      // `*.pin` matches only one level down: list each secret key at the top level as well.
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        ...['password', 'pin', 'apiKey'].flatMap((key: string): string[] => [key, `*.${key}`]),
      ],
      censor: '[Redacted]', // or `remove: true` to drop the keys
    },
  };
  return pino(options, destination);
}
```

- The level comes from the project's validated config. No `process.env.LOG_LEVEL ?? 'info'`, no
  `NODE_ENV` switch in code.
- No `transport` in code. `formatters.level` cannot be combined with
  `transport.targets` (pino throws). One destination, stdout, synchronous (the default): buffered
  `sync: false` can lose the last lines on a crash.
- Pretty output for local development is a pipe, not code: the dev script runs
  `node dist/main.js | pino-pretty` (or `tsx watch src/main.ts | pino-pretty`).
- Create the logger once and import it. Add new redact paths whenever a new secret field appears.
- Never log request bodies. `pino-http` does not log them by default; keep it that way (no custom
  `req` serializer that adds `body`).

Calls: data object first, message second, errors under the key `err` (any other key prints `{}`).

```typescript
logger.info({ port: 3000 }, 'Server listening');
logger.error({ err, accountId }, 'Sync failed');
if (logger.isLevelEnabled('debug')) logger.debug({ dump: buildExpensiveDump() }, 'State');
```

## 3. Trace id

The contract (W3C `traceparent`, one id per request or job) is in the `logging` skill. Implementation:
an `AsyncLocalStorage` store, read by `mixin`, so the global logger carries `traceId` everywhere
without passing a logger around.

```typescript
// logging/trace-context.ts
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

interface TraceStore {
  traceId: string;
}

const als: AsyncLocalStorage<TraceStore> = new AsyncLocalStorage<TraceStore>();
const TRACEPARENT: RegExp = /^00-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/;

export function newTraceId(): string {
  return randomBytes(16).toString('hex');
}

export function parseTraceId(header: string | undefined): string {
  const match: RegExpMatchArray | null = header ? TRACEPARENT.exec(header) : null;
  return match ? match[1] : newTraceId();
}

export function runWithTrace<T>(traceId: string, fn: () => T): T {
  return als.run({ traceId }, fn);
}

export function getTraceId(): string | undefined {
  return als.getStore()?.traceId; // undefined outside a request/job; mixin then adds nothing useful
}
```

HTTP: `pino-http` takes the trace id as the request id, a middleware echoes the header and runs the
rest of the chain inside the store.

```typescript
// middleware/trace.ts
import type { Logger } from 'pino';
import pinoHttp, { type HttpLogger } from 'pino-http';
import type { NextFunction, Request, Response } from 'express';

export function createRequestLogger(logger: Logger): HttpLogger {
  return pinoHttp({
    logger,
    genReqId: (req) => parseTraceId(req.headers['traceparent'] as string | undefined),
    // res.err: set by the error handler (below); the completion line is the error's one log line.
    customLogLevel: (req, res) =>
      res.err !== undefined
        ? 'error'
        : res.statusCode >= 500
          ? 'warn' // a mapped failure, e.g. an upstream is unavailable
          : // Express strips a router's mount path from req.url; originalUrl keeps it.
            res.statusCode < 400 && !(req.originalUrl ?? req.url ?? '').startsWith('/api')
            ? 'silent' // static files and the app shell
            : 'info',
    // pino-http invents Error('failed with status code …') for a 5xx without res.err; its stack
    // only points into pino-http, so drop it.
    customErrorObject: (_req, res, _error, fields) =>
      res.err === undefined ? { res: fields.res, responseTime: fields.responseTime } : fields,
    customErrorMessage: (_req, res) =>
      res.err === undefined ? 'request completed' : 'request failed',
  });
}

// The Express error handler hands the error over instead of logging it a second time:
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
  res.err = err instanceof Error ? err : new Error(String(err));
  res.status(500).json({ error: 'Internal Server Error' });
});

export function traceMiddleware(req: Request, res: Response, next: NextFunction): void {
  const traceId: string = parseTraceId(req.headers['traceparent'] as string | undefined);
  res.setHeader('traceparent', `00-${traceId}-${randomBytes(8).toString('hex')}-01`);
  runWithTrace(traceId, next);
}
```

Mount order: `app.use(traceMiddleware)` first, then `app.use(createRequestLogger(logger))`. Inside
handlers use `req.log` (bound to the request) or the global logger; both carry `traceId`. Pass
`req.id` nowhere else — it equals the trace id.

Background jobs (schedulers, imports) have no request: wrap each run in the same store with a fresh
id, and add job context with a child logger.

```typescript
await runWithTrace(newTraceId(), async (): Promise<void> => {
  const jobLog: Logger = logger.child({ job: 'bank-sync' });
  jobLog.info('Started');
  await syncAll();
});
```

Race note: `mixin` reads the store at log time, so concurrent requests and jobs never share an id as
long as each runs inside its own `run`. Never set the id on a module-level variable.

## 4. Testing

Pass a writable stream as the destination and assert the parsed JSON lines in Vitest. The logger is
then silent in the test output and the assertions need no mocks.

```typescript
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';

function captureLogger(): {
  logger: Logger;
  lines: () => Record<string, unknown>[];
} {
  const chunks: string[] = [];
  const stream: Writable = new Writable({
    write(chunk: Buffer, _enc: string, cb: () => void): void {
      chunks.push(chunk.toString());
      cb();
    },
  });
  const logger: Logger = createLogger({ level: 'debug', service: 'test' }, stream);
  return {
    logger,
    lines: () =>
      chunks
        .join('')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l)),
  };
}

describe('logger', () => {
  it('adds the trace id and redacts secrets', () => {
    const { logger, lines } = captureLogger();
    runWithTrace('a'.repeat(32), () => logger.info({ user: { password: 'x' } }, 'hello'));
    expect(lines()[0]).toMatchObject({
      level: 'info',
      traceId: 'a'.repeat(32),
      msg: 'hello',
    });
    expect(lines()[0]).not.toHaveProperty('user.password', 'x');
  });
});
```

Assert on level, `msg`, `traceId` and structured fields, never on the timestamp.

## Guidelines

- JSON on stdout everywhere except a developer's terminal, where the dev script pipes it through
  `pino-pretty`. Never ship pretty output to a collector.
- Data first, message second; no values concatenated into the message string.
- Errors under `err`; secrets and tokens go through `redact`, bodies are not logged at all.
- One root logger; child loggers per job; `req.log` per request.
- Every code path that starts work outside an HTTP request enters `runWithTrace`.
