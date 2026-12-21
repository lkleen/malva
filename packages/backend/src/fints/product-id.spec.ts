import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decodeProductId,
  EMBEDDED_PRODUCT_ID_FILE,
  encodeProductId,
  readEmbeddedProductId,
  resolveFintsProductId,
  writeEmbeddedProductId,
} from './product-id';

/** Made up; the real ID never appears in the repository. */
const TEST_ID: string = 'ABCDEF0123456789ABCDEF012';
const OTHER_ID: string = 'ZYXWVUTSRQPONMLKJIHGFEDCB';

describe('FinTS product ID', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'malva-fints-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips through the embedded form', () => {
    expect(decodeProductId(encodeProductId(TEST_ID))).toBe(TEST_ID);
  });

  it('does not store the ID as readable text', () => {
    writeEmbeddedProductId(TEST_ID, dir);
    const content: string = readFileSync(join(dir, EMBEDDED_PRODUCT_ID_FILE), 'utf8');
    expect(content).not.toContain(TEST_ID);
    expect(readEmbeddedProductId(dir)).toBe(TEST_ID);
  });

  it('refuses a value that is not a product ID, without echoing it', () => {
    expect(() => encodeProductId('not-an-id')).toThrow(/25 characters/);
    expect(() => encodeProductId('not-an-id')).not.toThrow(/not-an-id/);
  });

  it('throws on a corrupt embedded file', () => {
    writeFileSync(join(dir, EMBEDDED_PRODUCT_ID_FILE), '{"key":1}');
    expect(() => readEmbeddedProductId(dir)).toThrow(/corrupt/);
  });

  it('is null when nothing is set or embedded', () => {
    expect(resolveFintsProductId({ fromEnvironment: undefined, embeddedDir: dir })).toBeNull();
  });

  it('uses the embedded ID of an official build', () => {
    writeEmbeddedProductId(TEST_ID, dir);
    expect(resolveFintsProductId({ fromEnvironment: undefined, embeddedDir: dir })).toEqual({
      value: TEST_ID,
      source: 'build',
    });
  });

  it('prefers FINTS_PRODUCT_ID over an embedded ID', () => {
    writeEmbeddedProductId(TEST_ID, dir);
    expect(resolveFintsProductId({ fromEnvironment: OTHER_ID, embeddedDir: dir })).toEqual({
      value: OTHER_ID,
      source: 'environment',
    });
  });
});
