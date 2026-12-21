import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LogFiles } from './log-files';

let dir: string;
let current: Date;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'malva-logs-'));
  current = new Date('2026-12-21T10:00:00Z');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function make(extra: { maxTotalBytes?: number } = {}): LogFiles {
  return new LogFiles({ dir, now: () => current, ...extra });
}

function touch(name: string, content: string): void {
  writeFileSync(join(dir, name), content);
}

describe('LogFiles', () => {
  it('appends lines to the file of the current UTC day', () => {
    const logs: LogFiles = make();
    logs.write('{"a":1}');
    logs.write('{"a":2}');
    expect(readFileSync(join(dir, 'malva-2026-12-21.log'), 'utf8')).toBe('{"a":1}\n{"a":2}\n');
  });

  it('starts a new file when the day changes', () => {
    const logs: LogFiles = make();
    logs.write('one');
    current = new Date('2026-12-22T00:00:01Z');
    logs.write('two');
    expect(readFileSync(join(dir, 'malva-2026-12-21.log'), 'utf8')).toBe('one\n');
    expect(readFileSync(join(dir, 'malva-2026-12-22.log'), 'utf8')).toBe('two\n');
  });

  it('prunes files older than 14 days on construction and keeps newer ones', () => {
    touch('malva-2026-12-06.log', 'old');
    touch('malva-2026-12-07.log', 'edge');
    make();
    expect(existsSync(join(dir, 'malva-2026-12-06.log'))).toBe(false);
    expect(existsSync(join(dir, 'malva-2026-12-07.log'))).toBe(true);
  });

  it('prunes at the day change', () => {
    const logs: LogFiles = make();
    touch('malva-2026-12-07.log', 'edge');
    current = new Date('2026-12-22T00:00:01Z');
    logs.write('x');
    expect(existsSync(join(dir, 'malva-2026-12-07.log'))).toBe(false);
  });

  it('removes the oldest files above the size cap but never today', () => {
    touch('malva-2026-12-18.log', 'aaaaaaaaaa');
    touch('malva-2026-12-19.log', 'bbbbbbbbbb');
    touch('malva-2026-12-21.log', 'cccccccccc');
    make({ maxTotalBytes: 15 });
    expect(existsSync(join(dir, 'malva-2026-12-18.log'))).toBe(false);
    expect(existsSync(join(dir, 'malva-2026-12-19.log'))).toBe(false);
    expect(existsSync(join(dir, 'malva-2026-12-21.log'))).toBe(true);
  });

  it('leaves non-matching files untouched', () => {
    touch('notes.txt', 'keep');
    touch('malva-2020-01-01.log.bak', 'keep');
    make({ maxTotalBytes: 0 });
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
    expect(existsSync(join(dir, 'malva-2020-01-01.log.bak'))).toBe(true);
  });
});
