import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Malva's FinTS product registration number from the Deutsche Kreditwirtschaft. It goes only into
 * the HKVVB field "Produktbezeichnung".
 *
 * The registration terms forbid it in the public source, but allow it in official, unmodified
 * builds as long as it is not openly visible. So it is never in git: official release builds embed
 * it (see `embed-product-id.ts`), and anyone who builds Malva themselves registers their own
 * product and sets `FINTS_PRODUCT_ID`. See README.md, "FinTS product ID".
 */

/** A DK product registration number: 25 characters, digits and capital letters. */
export const FINTS_PRODUCT_ID_PATTERN: RegExp = /^[0-9A-Z]{25}$/;

/** Written next to the compiled module, `dist/fints/`, by official release builds only. */
export const EMBEDDED_PRODUCT_ID_FILE: string = 'product-id.embedded.json';

/**
 * The embedded form: the ID XOR a random key, both base64. Obfuscation, not encryption — the
 * image has to be able to read it, so anyone with the image can. The terms only ask that the
 * number is not openly visible.
 */
interface EmbeddedProductId {
  readonly key: string;
  readonly data: string;
}

/** Where the product ID in use came from; never log the ID itself. */
export type FintsProductIdSource = 'environment' | 'build';

export interface FintsProductId {
  readonly value: string;
  readonly source: FintsProductIdSource;
}

export interface ResolveFintsProductIdParams {
  /** `FINTS_PRODUCT_ID` as validated by the config (`undefined` when not set). */
  readonly fromEnvironment: string | undefined;
  /** The directory that may hold `EMBEDDED_PRODUCT_ID_FILE`. */
  readonly embeddedDir: string;
}

function assertProductId(value: string): void {
  if (!FINTS_PRODUCT_ID_PATTERN.test(value)) {
    // The value itself is deliberately not part of the message.
    throw new Error('A FinTS product ID must be 25 characters, digits and capital letters');
  }
}

function xor(data: Buffer, key: Buffer): Buffer {
  const result: Buffer = Buffer.alloc(data.length);
  for (let index: number = 0; index < data.length; index++) {
    // readUInt8 throws when `key` is shorter than `data`.
    result.writeUInt8(data.readUInt8(index) ^ key.readUInt8(index), index);
  }
  return result;
}

export function encodeProductId(productId: string): EmbeddedProductId {
  assertProductId(productId);
  const plain: Buffer = Buffer.from(productId, 'utf8');
  const key: Buffer = randomBytes(plain.length);
  return { key: key.toString('base64'), data: xor(plain, key).toString('base64') };
}

export function decodeProductId(embedded: EmbeddedProductId): string {
  const key: Buffer = Buffer.from(embedded.key, 'base64');
  const data: Buffer = Buffer.from(embedded.data, 'base64');
  if (key.length !== data.length) throw new Error('The embedded FinTS product ID is corrupt');
  const productId: string = xor(data, key).toString('utf8');
  assertProductId(productId);
  return productId;
}

/** Writes the embedded form into `dir` (a build's `dist/fints`). */
export function writeEmbeddedProductId(productId: string, dir: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, EMBEDDED_PRODUCT_ID_FILE), JSON.stringify(encodeProductId(productId)));
}

/** The ID an official build embedded in `dir`, or `null` when this build has none. */
export function readEmbeddedProductId(dir: string): string | null {
  const path: string = join(dir, EMBEDDED_PRODUCT_ID_FILE);
  if (!existsSync(path)) return null;
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as Record<string, unknown>)['key'] !== 'string' ||
    typeof (parsed as Record<string, unknown>)['data'] !== 'string'
  ) {
    throw new Error('The embedded FinTS product ID is corrupt');
  }
  return decodeProductId(parsed as EmbeddedProductId);
}

/**
 * The product ID this instance uses: `FINTS_PRODUCT_ID` first (own builds, local development),
 * else the one an official build embedded. `null` means no FinTS sync: a build without an ID
 * never borrows another product's — statements are then uploaded as CAMT files.
 */
export function resolveFintsProductId(params: ResolveFintsProductIdParams): FintsProductId | null {
  if (params.fromEnvironment !== undefined) {
    return { value: params.fromEnvironment, source: 'environment' };
  }
  const embedded: string | null = readEmbeddedProductId(params.embeddedDir);
  return embedded === null ? null : { value: embedded, source: 'build' };
}
