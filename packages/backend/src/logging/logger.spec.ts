import { describe, expect, it } from 'vitest';
import { createLogger, getLogger } from './logger';
import { captureLogs } from './testing/capture-logs.fixture';
import type { LogCapture } from './testing/capture-logs.fixture';
import { runWithTrace } from './trace-context';

const TRACE_ID: string = 'a1'.repeat(16);
const CANARY: string = 'canary-4711';

describe('the logger', () => {
  it('writes ISO time, text level, service, trace id and message', () => {
    const capture: LogCapture = captureLogs();

    runWithTrace(TRACE_ID, () => getLogger().info({ port: 3000 }, 'Server listening'));

    expect(capture.lines()).toEqual([
      {
        level: 'info',
        time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
        service: 'malva-backend',
        traceId: TRACE_ID,
        port: 3000,
        msg: 'Server listening',
      },
    ]);
  });

  it('has no trace id outside a request', () => {
    const capture: LogCapture = captureLogs();

    getLogger().info('Shutting down');

    expect(capture.lines()[0]).not.toHaveProperty('traceId');
  });

  it('writes the trace id once from a child that is bound to it', () => {
    const capture: LogCapture = captureLogs();

    runWithTrace(TRACE_ID, () => capture.logger.child({ traceId: TRACE_ID }).info('x'));

    expect(capture.text().split('"traceId"')).toHaveLength(2);
  });

  it.each([
    'pin',
    'tan',
    'password',
    'credentialsKey',
    'CREDENTIALS_KEY',
    'INTERNAL_PROXY_SECRET',
    'FINTS_PRODUCT_ID',
    'productId',
    'authorization',
    'cookie',
    'x-internal-auth-secret',
  ])('redacts %s at the top level, one level down and in child bindings', (key: string) => {
    const capture: LogCapture = captureLogs();

    capture.logger.trace({ [key]: CANARY, nested: { [key]: CANARY } }, 'x');
    capture.logger.child({ [key]: CANARY, nested: { [key]: CANARY } }).trace('x');

    expect(capture.lines()).toHaveLength(2);
    expect(capture.text()).toContain('[Redacted]');
    expect(capture.text()).not.toContain(CANARY);
  });

  it('never uses the message of an error as the message of a line', () => {
    const capture: LogCapture = captureLogs();
    const err: Error = new SyntaxError(CANARY);

    capture.logger.error({ err });
    capture.logger.error(err);
    capture.logger.error(err, 'Import failed');

    expect(capture.lines().map((line) => line['msg'])).toEqual([
      'No message',
      'No message',
      'Import failed',
    ]);
    expect(capture.text()).not.toContain(CANARY);
  });

  it('logs nothing below its level', () => {
    expect(createLogger('info').isLevelEnabled('debug')).toBe(false);
  });
});
