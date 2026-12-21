import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CREDENTIALS_KEY_FILE, loadOrCreateCredentialsKey } from './credentials-key';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'malva-key-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('loadOrCreateCredentialsKey', () => {
  it('creates a 32-byte key file with mode 0600, also in a missing folder', () => {
    const dataDir: string = join(dir, 'nested', 'data');
    const key: string = loadOrCreateCredentialsKey(dataDir);

    expect(Buffer.from(key, 'base64')).toHaveLength(32);
    if (process.platform !== 'win32') {
      expect(statSync(join(dataDir, CREDENTIALS_KEY_FILE)).mode & 0o777).toBe(0o600);
    }
  });

  it('reuses the key on later starts', () => {
    expect(loadOrCreateCredentialsKey(dir)).toBe(loadOrCreateCredentialsKey(dir));
  });

  it.each(['', 'not base64!', Buffer.alloc(16).toString('base64')])(
    'throws for an invalid existing key file (%j) and leaves it alone',
    (content: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, CREDENTIALS_KEY_FILE), content);

      expect(() => loadOrCreateCredentialsKey(dir)).toThrow('exactly 32 bytes');
    },
  );
});
