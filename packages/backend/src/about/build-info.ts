import { execFile } from 'node:child_process';
import type { ExecFileException } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { About, BuildInfo } from '@malva/shared/contracts/about';
import { getLogger } from '../logging/logger';

/** Written next to the compiled backend, `dist/`, by `write-build-info.ts` in official builds. */
export const BUILD_INFO_FILE: string = 'build-info.json';

/** Git is asked on every `GET /api/about`, so it must not hang the request. */
const GIT_TIMEOUT_MS: number = 5_000;

/** Answers the About page; called on every request. */
export type AboutProvider = () => Promise<About>;

const BuildInfoSchema: z.ZodType<BuildInfo> = z.object({
  state: z.enum(['release', 'commit', 'uncommitted']),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
});

function parseBuildInfo(value: unknown, source: string): BuildInfo {
  const result: z.SafeParseReturnType<BuildInfo, BuildInfo> = BuildInfoSchema.safeParse(value);
  if (!result.success) {
    const problems: string = result.error.issues
      .map((issue: z.ZodIssue): string => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`${source} is not valid build info (${problems})`);
  }
  return result.data;
}

/** The version from a `package.json`; throws when it has none. */
export function readAppVersion(packageJsonPath: string): string {
  const pkg: unknown = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  const version: unknown =
    typeof pkg === 'object' && pkg !== null
      ? (pkg as Record<string, unknown>)['version']
      : undefined;
  if (typeof version !== 'string') throw new Error(`${packageJsonPath} has no version`);
  return version;
}

/** Writes the build info into `distDir`, after the same validation reading applies. */
export function writeBuildInfo(build: BuildInfo, distDir: string): void {
  const valid: BuildInfo = parseBuildInfo(build, 'The build info to write');
  writeFileSync(join(distDir, BUILD_INFO_FILE), JSON.stringify(valid));
}

/** The build info an official build wrote into `distDir`, or `null` when there is none. */
export function readBuildInfo(distDir: string): BuildInfo | null {
  const path: string = join(distDir, BUILD_INFO_FILE);
  if (!existsSync(path)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err: unknown) {
    throw new Error(`${path} is not valid JSON`, { cause: err });
  }
  return parseBuildInfo(parsed, path);
}

function runGit(args: readonly string[], cwd: string): Promise<string> {
  return new Promise<string>(
    (resolve: (stdout: string) => void, reject: (err: Error) => void): void => {
      execFile(
        'git',
        args,
        {
          cwd,
          timeout: GIT_TIMEOUT_MS,
          encoding: 'utf8',
          // Status must not take the index lock while the user works with git.
          env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
        },
        (error: ExecFileException | null, stdout: string): void => {
          if (error !== null) {
            reject(error);
            return;
          }
          resolve(stdout);
        },
      );
    },
  );
}

/**
 * The build info from the git checkout around `dir`, asked on every call. `null` when git is
 * missing or `dir` is not in a repository: the only failure that is not an error.
 */
export async function readGitBuildInfo(dir: string): Promise<BuildInfo | null> {
  let commit: string;
  let status: string;
  try {
    commit = (await runGit(['rev-parse', 'HEAD'], dir)).trim();
    status = await runGit(['status', '--porcelain'], dir);
  } catch (err: unknown) {
    getLogger().debug(
      { err },
      'No build info from git: git is missing or this is not a repository',
    );
    return null;
  }
  const state: BuildInfo['state'] = status.trim() === '' ? 'commit' : 'uncommitted';
  return parseBuildInfo({ state, commit }, 'The git checkout');
}

export interface AboutProviderParams {
  /** The last release's version, from `package.json`. */
  readonly version: string;
  /** The backend's dist directory: holds the embedded build info, and git is asked from there. */
  readonly distDir: string;
}

/**
 * Reads the embedded build info once, so a malformed file fails at startup. When there is one it
 * is always used; otherwise git is asked on every request.
 */
export function createAboutProvider(params: AboutProviderParams): AboutProvider {
  const embedded: BuildInfo | null = readBuildInfo(params.distDir);
  return async (): Promise<About> => {
    const build: BuildInfo | null = embedded ?? (await readGitBuildInfo(params.distDir));
    return { version: params.version, build };
  };
}
