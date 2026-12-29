/**
 * Which Malva is running, for the About page.
 *
 * Declared here once and imported by both packages; never re-declare it on either side.
 */

/**
 * `release`: the tagged release itself; `commit`: another commit; `uncommitted`: a commit plus
 * changes that are not committed.
 */
export type BuildState = 'release' | 'commit' | 'uncommitted';

export interface BuildInfo {
  readonly state: BuildState;
  /** The full commit hash (40 hex digits). */
  readonly commit: string;
}

/**
 * `GET /api/about`. `version`: the version of the last release (`x.y.z`). `build` is `null` when
 * the commit is unknown, e.g. in a self-built image without the build arguments.
 */
export interface About {
  readonly version: string;
  readonly build: BuildInfo | null;
}
