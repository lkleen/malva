import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CREDENTIALS_KEY_FILE: string = 'credentials.key';
const KEY_BYTES: number = 32;
const BASE64_PATTERN: RegExp = /^[A-Za-z0-9+/]+={0,2}$/;

function readKey(file: string): string {
  const value: string = readFileSync(file, 'utf8').trim();
  if (!BASE64_PATTERN.test(value) || Buffer.from(value, 'base64').length !== KEY_BYTES) {
    throw new Error(
      `${file} is not a base64 key of exactly ${KEY_BYTES} bytes. Restore it from a backup: ` +
        'a new key would make the stored bank PINs unreadable.',
    );
  }
  return value;
}

/**
 * The server key that encrypts the bank PINs: base64 of 32 random bytes in `credentials.key` in
 * the data folder (mode 0600). Created on first start, reused afterwards; an existing file that
 * is not a valid key is an error, never replaced.
 */
export function loadOrCreateCredentialsKey(dataDir: string): string {
  mkdirSync(dataDir, { recursive: true });
  const file: string = join(dataDir, CREDENTIALS_KEY_FILE);
  const key: string = randomBytes(KEY_BYTES).toString('base64');
  try {
    // 'wx' fails if the file exists, so a concurrent first start cannot overwrite the key.
    writeFileSync(file, `${key}\n`, { flag: 'wx', mode: 0o600 });
    return key;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return readKey(file);
  }
}
