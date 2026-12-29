import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { About, BuildInfo } from '@malva/shared/contracts/about';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger, installLogger } from '../logging/logger';
import {
  BUILD_INFO_FILE,
  createAboutProvider,
  readAppVersion,
  readBuildInfo,
  readGitBuildInfo,
  writeBuildInfo,
} from './build-info';
import type { AboutProvider } from './build-info';

const COMMIT: string = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const OTHER_COMMIT: string = '0123456789abcdef0123456789abcdef01234567';

/** Commits with a fixed identity, so the test does not depend on the machine's git config. */
const GIT_IDENTITY: string[] = [
  '-c',
  'user.name=Test',
  '-c',
  'user.email=test@example.com',
  '-c',
  'commit.gpgsign=false',
];

function git(dir: string, args: string[]): string {
  return execFileSync('git', [...GIT_IDENTITY, ...args], { cwd: dir, encoding: 'utf8' });
}

/** A repository with one commit, in a temporary directory that is not the malva repository. */
function initRepo(dir: string): string {
  git(dir, ['init', '-q']);
  writeFileSync(join(dir, 'file.txt'), 'first');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'first']);
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

beforeAll(() => {
  // Silent: the git fallback logs at debug through the installed logger.
  installLogger(createLogger('silent'));
});

describe('build info', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'malva-about-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('is null when no build info is embedded', () => {
    expect(readBuildInfo(dir)).toBeNull();
  });

  it('round-trips a written build info', () => {
    const build: BuildInfo = { state: 'release', commit: COMMIT };
    writeBuildInfo(build, dir);
    expect(readBuildInfo(dir)).toEqual(build);
    expect(JSON.parse(readFileSync(join(dir, BUILD_INFO_FILE), 'utf8'))).toEqual(build);
  });

  it.each([
    ['an unknown state', { state: 'nightly', commit: COMMIT }],
    ['a short commit', { state: 'commit', commit: 'a1b2c3' }],
    ['an upper-case commit', { state: 'commit', commit: COMMIT.toUpperCase() }],
    ['a missing commit', { state: 'commit' }],
  ])('throws on a malformed embedded file with %s', (_label: string, content: unknown) => {
    writeFileSync(join(dir, BUILD_INFO_FILE), JSON.stringify(content));
    expect(() => readBuildInfo(dir)).toThrow(/not valid build info/);
  });

  it('throws on embedded content that is not JSON', () => {
    writeFileSync(join(dir, BUILD_INFO_FILE), '{not json');
    expect(() => readBuildInfo(dir)).toThrow(/not valid JSON/);
  });

  it('refuses to write an invalid build info', () => {
    const invalid: BuildInfo = { state: 'commit', commit: 'short' };
    expect(() => writeBuildInfo(invalid, dir)).toThrow(/not valid build info/);
  });

  it('reads the version of a package.json', () => {
    const path: string = join(dir, 'package.json');
    writeFileSync(path, JSON.stringify({ version: '1.4.0' }));
    expect(readAppVersion(path)).toBe('1.4.0');
  });

  it('throws when a package.json has no version', () => {
    const path: string = join(dir, 'package.json');
    writeFileSync(path, JSON.stringify({ name: 'backend' }));
    expect(() => readAppVersion(path)).toThrow(/has no version/);
  });
});

describe('git build info', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'malva-git-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reports a clean checkout as a commit', async () => {
    const head: string = initRepo(dir);
    expect(await readGitBuildInfo(dir)).toEqual({ state: 'commit', commit: head });
  });

  it('reports uncommitted changes as uncommitted', async () => {
    const head: string = initRepo(dir);
    writeFileSync(join(dir, 'file.txt'), 'changed');
    expect(await readGitBuildInfo(dir)).toEqual({ state: 'uncommitted', commit: head });
  });

  it('is null outside a repository', async () => {
    expect(await readGitBuildInfo(dir)).toBeNull();
  });
});

describe('about provider', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'malva-provider-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers the embedded build info, not what git says', async () => {
    const head: string = initRepo(dir);
    writeBuildInfo({ state: 'release', commit: OTHER_COMMIT }, dir);
    const about: AboutProvider = createAboutProvider({ version: '2.0.0', distDir: dir });

    const result: About = await about();
    expect(result).toEqual({ version: '2.0.0', build: { state: 'release', commit: OTHER_COMMIT } });
    expect(result.build?.commit).not.toBe(head);
  });

  it('asks git on every call when nothing is embedded', async () => {
    const head: string = initRepo(dir);
    const about: AboutProvider = createAboutProvider({ version: '2.0.0', distDir: dir });

    expect(await about()).toEqual({
      version: '2.0.0',
      build: { state: 'commit', commit: head },
    });
    writeFileSync(join(dir, 'file.txt'), 'changed');
    expect(await about()).toEqual({
      version: '2.0.0',
      build: { state: 'uncommitted', commit: head },
    });
  });

  it('answers a null build outside a repository', async () => {
    const about: AboutProvider = createAboutProvider({ version: '2.0.0', distDir: dir });
    expect(await about()).toEqual({ version: '2.0.0', build: null });
  });

  it('fails at creation on a malformed embedded file', () => {
    writeFileSync(join(dir, BUILD_INFO_FILE), JSON.stringify({ state: 'release', commit: 'x' }));
    expect(() => createAboutProvider({ version: '2.0.0', distDir: dir })).toThrow(
      /not valid build info/,
    );
  });
});
