import type { BuildInfo, BuildState } from '@malva/shared/contracts/about';
import { writeBuildInfo } from './build-info';

/**
 * Writes the build info of an official build into the backend's dist directory. Run by the release
 * build only:
 *
 *   node dist/about/write-build-info.js <commit> <release|commit|uncommitted> <backend dist directory>
 */
function main(): void {
  const [commit, state, distDir] = process.argv.slice(2);
  if (commit === undefined || state === undefined || distDir === undefined) {
    throw new Error(
      'Usage: write-build-info.js <commit> <release|commit|uncommitted> <backend dist directory>',
    );
  }
  const build: BuildInfo = { state: state as BuildState, commit };
  writeBuildInfo(build, distDir);
  // eslint-disable-next-line no-console
  console.log(`[write-build-info] Build info written (${state})`);
}

main();
