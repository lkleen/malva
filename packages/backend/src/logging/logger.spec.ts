import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger';
import { runWithTrace } from './trace-context';

interface Capture {
  lines: () => Record<string, unknown>[];
  raw: () => string;
  stream: Writable;
}

function capture(): Capture {
  const chunks: string[] = [];
  const stream: Writable = new Writable({
    write(chunk: Buffer, _enc: BufferEncoding, done: () => void): void {
      chunks.push(chunk.toString());
      done();
    },
  });
  return {
    stream,
    raw: (): string => chunks.join(''),
    lines: (): Record<string, unknown>[] =>
      chunks
        .join('')
        .split('\n')
        .filter((l: string) => l !== '')
        .map((l: string) => JSON.parse(l) as Record<string, unknown>),
  };
}

describe('createLogger', () => {
  it('writes an ISO time, a string level and the current traceId', () => {
    const { stream, lines } = capture();
    runWithTrace('trace-1', () => createLogger(stream).info({ a: 1 }, 'hello'));
    const line: Record<string, unknown> = lines()[0] as Record<string, unknown>;
    expect(new Date(line['time'] as string).toISOString()).toBe(line['time']);
    expect(line['level']).toBe('info');
    expect(line['traceId']).toBe('trace-1');
    expect(line['msg']).toBe('hello');
  });

  it('omits traceId outside a trace', () => {
    const { stream, lines } = capture();
    createLogger(stream).info('x');
    expect(lines()[0]).not.toHaveProperty('traceId');
  });

  it('redacts a pin', () => {
    const { stream, lines } = capture();
    createLogger(stream).info({ body: { pin: '12345' } }, 'x');
    expect(JSON.stringify(lines()[0])).not.toContain('12345');
    expect(lines()[0]).toMatchObject({ body: { pin: '[Redacted]' } });
  });

  it('redacts a top-level secret field', () => {
    const { stream, lines } = capture();
    createLogger(stream).info({ pin: '12345', tan: '678' }, 'x');
    expect(JSON.stringify(lines()[0])).not.toMatch(/12345|678/);
  });

  it('writes the traceId once when a child logger is bound to it', () => {
    const { stream, raw } = capture();
    runWithTrace('trace-1', (): void =>
      createLogger(stream).child({ traceId: 'trace-1' }).info('x'),
    );
    expect(raw().match(/"traceId"/g)).toHaveLength(1);
  });
});
