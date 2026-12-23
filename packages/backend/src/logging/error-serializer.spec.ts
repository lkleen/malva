import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { translatePostgresError } from '../repositories/pg-errors';
import { serializeError, WITHHELD_MESSAGE } from './error-serializer';
import type { SerializedError } from './error-serializer';

const CANARY: string = 'canary-4711';

async function errorOf(work: () => unknown): Promise<unknown> {
  try {
    await work();
  } catch (error: unknown) {
    return error;
  }
  throw new Error('Expected a failure');
}

describe('serializeError', () => {
  it('keeps type, message, stack and harmless fields, and drops every other field', () => {
    const error: Error = Object.assign(new TypeError('connect failed'), {
      code: 'ECONNREFUSED',
      syscall: 'connect',
      body: CANARY,
      anything: { nested: CANARY },
      column: { not: 'a string' },
    });

    const result: SerializedError = serializeError(error);

    expect(result).toEqual({
      type: 'TypeError',
      message: 'connect failed',
      stack: expect.stringMatching(/^TypeError: connect failed\n\s+at /),
      code: 'ECONNREFUSED',
      syscall: 'connect',
    });
  });

  it('withholds the message of a JSON syntax error, in the stack too', async () => {
    const error: unknown = await errorOf(() => JSON.parse(`${CANARY} {`));
    expect(String(error)).toContain('canary');

    const result: SerializedError = serializeError(error);

    expect(result.type).toBe('SyntaxError');
    expect(result.message).toBe(WITHHELD_MESSAGE);
    expect(result.stack).toMatch(/\n\s+at /);
    expect(JSON.stringify(result)).not.toContain('canary');
  });

  it('withholds a multi-line message completely', () => {
    const result: SerializedError = serializeError(
      new SyntaxError(`first ${CANARY}\n    at ${CANARY} (file.ts:1:1)\nlast ${CANARY}`),
    );

    expect(JSON.stringify(result)).not.toContain(CANARY);
  });

  it('withholds the message of a ZodError', async () => {
    const error: unknown = await errorOf(() => z.enum(['a', 'b']).parse(CANARY));

    expect(JSON.stringify(serializeError(error))).not.toContain(CANARY);
  });

  it('withholds mysql2 messages and drops the SQL', () => {
    const error: Error = Object.assign(new Error(`Duplicate entry '${CANARY}' for key 'x'`), {
      code: 'ER_DUP_ENTRY',
      errno: 1062,
      sqlState: '23000',
      sqlMessage: `Duplicate entry '${CANARY}' for key 'x'`,
      sql: `INSERT INTO konto VALUES ('${CANARY}')`,
    });

    const result: SerializedError = serializeError(error);

    expect(result).toMatchObject({ code: 'ER_DUP_ENTRY', errno: 1062, message: WITHHELD_MESSAGE });
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });

  it('withholds a refused PostgreSQL login, which names the database user', () => {
    const error: Error = Object.assign(
      new Error(`password authentication failed for user "${CANARY}"`),
      { code: '28P01' },
    );

    expect(JSON.stringify(serializeError(error))).not.toContain(CANARY);
  });

  it('serializes causes and aggregated errors with the same rules, and survives cycles', () => {
    const inner: Error = Object.assign(new SyntaxError(CANARY), { body: CANARY });
    const aggregate: AggregateError = new AggregateError([inner, CANARY], 'several failed');
    const outer: Error = new Error('outer', { cause: aggregate });
    inner.cause = outer;

    const result: SerializedError = serializeError(outer);

    expect(result).toMatchObject({
      message: 'outer',
      cause: {
        type: 'AggregateError',
        message: 'several failed',
        errors: [{ type: 'SyntaxError', message: WITHHELD_MESSAGE }, { type: 'string' }],
      },
    });
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });

  it.each([CANARY, { password: CANARY }, null, undefined])(
    'logs only the type of a thrown value that is no Error',
    (value: unknown) => {
      expect(JSON.stringify(serializeError(value))).not.toContain(CANARY);
    },
  );
});

describe('serializeError with real PostgreSQL errors', () => {
  let pglite: PGlite;

  beforeAll(async () => {
    pglite = new PGlite();
    await pglite.exec(`
      CREATE TABLE secrets (
        iban TEXT PRIMARY KEY,
        amount INTEGER NOT NULL CONSTRAINT positive CHECK (amount > 0)
      );
      INSERT INTO secrets VALUES ('${CANARY}', 1);
    `);
  });

  afterAll(async () => {
    await pglite.close();
  });

  it.each([
    ['a duplicate key', '23505', [CANARY, 1]],
    ['a failing check', '23514', [`${CANARY}-new`, -1]],
    ['a missing value', '23502', [`${CANARY}-new`, null]],
  ])('keeps %s findable without its values', async (_label, code, params) => {
    const error: unknown = await errorOf(() =>
      pglite.query('INSERT INTO secrets VALUES ($1, $2)', params as unknown[]),
    );
    // The values really are on the error, so their absence below proves something.
    expect(JSON.stringify(error)).toContain(CANARY);

    const result: SerializedError = serializeError(error);

    expect(result).toMatchObject({ code, table: 'secrets', message: WITHHELD_MESSAGE });
    expect(JSON.stringify(result)).not.toContain(CANARY);
    expect(JSON.stringify(serializeError(translatePostgresError(error)))).not.toContain(CANARY);
  });

  it('withholds a value that does not parse', async () => {
    const error: unknown = await errorOf(() => pglite.query(`SELECT CAST('${CANARY}' AS INTEGER)`));
    expect(String(error)).toContain(CANARY);

    const result: SerializedError = serializeError(error);

    expect(result['code']).toBe('22P02');
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });

  it('keeps the message of a schema error', async () => {
    const error: unknown = await errorOf(() => pglite.query('SELECT * FROM nowhere'));

    expect(serializeError(error).message).toBe('relation "nowhere" does not exist');
  });
});
