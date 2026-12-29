# Versioned releases, release notes and an About page

**Status:** done

## Context

`release.yml` already builds images, archives and a GitHub release when a tag `x.y.z` is pushed, but
no tag was ever pushed. What is missing: a defined way to cut a release, release notes written for
users, and a version visible in the app. Without it, nobody can tell which Malva they run or what
changed. Outcome: one command cuts a release, CI refuses an inconsistent one, and Malva shows its
version and notes in English and German.

## Decisions

| Topic                     | Decision                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Starting a release        | `claude --agent create-tag` locally (version, notes, commit, tag, push, each confirmed). CI validates and publishes; it never creates tags. |
| About page                | Own page `/:locale/about`, opened from the user menu. Version details on top, release notes below.                                          |
| First version             | `0.1.0`, no `v` prefix (matches the existing tag trigger)                                                                                   |
| Image tags                | Release: `<version>`, `<major>.<minor>`, `latest`. Push to `main`: `edge`, `sha-<commit>`.                                                  |
| Version on the About page | The last release, extended by the commit when the build is not that release (below)                                                         |

- Release: `0.1.0`, "Released on December 28, 2026"
- Any other committed state (`edge` image, clean checkout): `0.1.0.f6c2999`, "Unreleased build"
- Local with uncommitted changes: `0.1.0.f6c2999+uncommitted`, "Unreleased build with uncommitted
  changes"
- Commit not known (a self-built image without build args): `0.1.0+unknown`, "Unreleased build", so it
  never passes for the release

This is a display format, not strict SemVer (four parts). Only the plain `0.1.0` is used for tags,
`package.json` and the FinTS product version. Only a release build shows a release date (from its
notes entry) and has its entry in the notes marked as the running version. The source and license
links open the exact commit the version refers to, with uncommitted changes the commit they are based
on; only when the commit is unknown do they open the repository. There is no separate commit row.

The prose and the release notes are separate areas. The version, source code and license stay on top;
below them are two tabs (`TabNavComponent`, as in the settings), each with its own URL:

- **The project** (`/:locale/about/project`, the default): author, focus, origin.
- **Release notes** (`/:locale/about/release-notes`): newest first.

The project texts are in both languages, worded as in the mockup:

- **Who makes Malva:** Lars Kleen in the first person: developed the skills and agents that build
  Malva and writes no code by hand. With links to https://larsworks.de and
  https://www.linkedin.com/in/lars-kleen-810189131/. Above the text a photo of Lars
  welding, cropped, without metadata, bundled with the app (the file is embedded in the mockup). No
  personal background.
- **What Malva is built for:** a web application from start to finish, built to run as a container
  (Docker Compose, Kubernetes, AWS Fargate, Azure Container Apps, Google Cloud Run), and as a
  self-contained package for one computer (Windows, macOS, Linux). The package's `README.txt`
  (`scripts/package-release.sh`) still says "local test build" and "For testing only"; reword it to
  match, keeping that it must not serve other people.
- **Where Malva comes from** (last): inspired by
  [Hibiscus](https://www.willuhn.de/products/hibiscus/) by Olaf Willuhn; started as
  `hibiscus-frontend`, a web interface for Hibiscus databases. Malva has its own FinTS
  product registration with the Deutsche Kreditwirtschaft; the text never shows the number.

`edge` is a common convention, not a formal standard: Alpine uses it for its development branch, and
Docker's `metadata-action` has a tag type of that name.

Technical choices:

- **Version source: `packages/backend/package.json`.** The backend already reads it at runtime for
  the FinTS product version, and it is in both the image and the archives. The release commit bumps
  it; CI checks that the tag matches. The other package versions become `0.0.0` (unused).
- **Commit and release flag** are written into built backends as `dist/build-info.json`, the way
  `embed-product-id.ts` does it. Without that file (`start:local`) the backend asks git for the commit
  and for uncommitted changes on each `GET /api/about`, so the answer stays right while files are
  edited. Without git, the commit is unknown.
- **Notes are bundled with the frontend**, not fetched: they work offline and always match the
  running version. The GitHub release text comes from the same English file.
- **Every release needs an entry in both languages.** Nothing user-facing means no release.

Not included: pre-releases (`-rc.1`), a check for newer versions (Malva would have to call out to
GitHub), automatic version bumps.

## Phases

### Phase A — Mockup, then stop for review

- **Status:** done
- **Started:** 2026-12-28 18:27
- **Ended:** 2026-12-29 10:37

1. Save this plan as `docs/plans/20261228-releases-about-page-planning.md`.
2. Build one HTML mockup with Malva's real tokens, rail, toolbar and fonts, and publish it as a
   private artifact. Load the `frontend-design`, `frontend` and `frontend-theming` skills first. It shows:
   - the user menu with the new "About Malva" item below "Settings"
   - the About page: name, version, release date; links to source code (this exact commit)
     and the AGPL-3.0 license; a tab with author, focus and origin, and a tab with the release notes (newest first, running version marked)
   - switches for release / after a release / uncommitted changes, English / German, light / dark, desktop / phone
   - a sample GitHub release page text

   The notes in it are marked as sample text.
   Mockup (private): https://claude.ai/artifact/TPmthJrWVdoHFPzGahpN2f

3. **Stop. Phases B to D start only after the user approves the mockup.** Changes from the review go
   into this plan, which then moves to `accepted`.

### Phase B — Version and notes in the app

- **Status:** done
- **Started:** 2026-12-29 10:40
- **Ended:** 2026-12-29 10:51

- **Contract:** `packages/shared/src/contracts/about.d.ts`
  ```ts
  /** What is running: a tagged release, another commit, or a commit plus uncommitted changes. */
  export type BuildState = 'release' | 'commit' | 'uncommitted';
  export interface BuildInfo {
    readonly state: BuildState;
    readonly commit: string;
  }
  /** `GET /api/about`. `version`: the last release. `build` is `null` when the commit is unknown. */
  export interface About {
    readonly version: string;
    readonly build: BuildInfo | null;
  }
  ```
- **Backend:** `src/about/build-info.ts` reads the version and build info. A missing file falls
  back to git, then to `null`; a malformed one fails startup. `src/about/write-build-info.ts` is the small CLI for builds.
  `readProductVersion()` in `server.ts` uses the same version reader. `src/routes/about.ts` is
  mounted in `app.ts` next to `/banks`: behind the auth gate, before `createUserDbMiddleware`, so it
  works without a user database.
- **Notes:** `packages/frontend/src/release-notes/{en,de}.json`, entries
  `{ version, date, sections: [{ category, items[] }] }` (features, changes, bugfixes), newest first, starting as `[]`. A spec checks that both files
  have the same versions, dates and number of items per category, in descending order.
- **Page:** `features/about/`, lazy, using `ViewToolbarComponent` and `TabNavComponent`, with one child route per tab. The route `:locale/about` goes
  before `:locale` in `app.routes.ts` with only `supportedLocaleGuard`, so it also opens before the
  database is set up. Loading and failure states follow the existing pattern with `TraceIdComponent`.
- **Menu:** the item in `user-menu.component.html` copies the settings link. New keys go into both
  `en.json` and `de.json`.
- **Docs:** route and page in `docs/architecture.md`.
- **Found on the way:** `angular.json` had no `assets`, so nothing in `public/` (the favicons, now the
  photo) was in any build. It has the entry now.

### Phase C — CI/CD and release process

- **Status:** done
- **Started:** 2026-12-29 10:40
- **Ended:** 2026-12-29 10:51

- **`scripts/release-notes.mjs <version>`** (no dependencies): fails unless the backend version is
  `<version>` and it is the newest entry in both files; prints the English entry as Markdown.
- **`release.yml`:**
  - on a tag, `checks` first runs that script and checks that the tagged commit is on `main`, so a
    bad tag stops before anything is published
  - add the missing `pnpm typecheck`
  - image tags as decided
  - `gh release create` uses `--notes-file` with the script's output instead of `--generate-notes`
- **`ci.yml`:** publish `edge` instead of `latest`.
- **`image.yml`:** pass the commit and whether it is a release as build args.
  Set `flavor: latest=false`, because `metadata-action` otherwise adds `latest` to semver tags by
  itself, which contradicts today's comments and docs.
- **`Dockerfile` and `package-release.sh`:** write `build-info.json` right after the product ID step.
  The image needs the commit as a build arg, because `.git` is not in the build context; the script
  asks git. Only `release.yml` on a tag sets the release flag.
- **Release setup:** copy the `release-notes` skill with `pnpm run copy-skills` in `claude-config`,
  and add a `## Releases` section to `CLAUDE.md` (branch, notes files, languages, entry format,
  audience, format command, version file, "every release needs an entry").
- **Docs:** README (image tags, how to release), `docs/architecture.md` (release packaging), and an
  ADR for the version source, tag flow and image tags.

### Phase D — Verify, push, first release

- **Status:** done
- **Started:** 2026-12-29 10:51
- **Ended:** 2026-12-29 12:18

1. Run the verification below, commit, push to `main`, watch CI.
2. **User:** anything that pulls `latest` and should keep following `main` must switch to `edge`.
   After the push, `latest` stays on its old state until the first release.
3. **User:** run `claude --agent create-tag` for `0.1.0`; it asks questions, so it can't run from
   this session. Its notes cover the whole history, one bullet per capability.
4. Check the outcome: GitHub release text and archives, the four image tags, the About page.

## Execution

| Step                      | Agent             | Model/effort  | Wave | Write set                                                                               | Reads                                          |
| ------------------------- | ----------------- | ------------- | ---- | --------------------------------------------------------------------------------------- | ---------------------------------------------- |
| A mockup                  | main session      | current       | 1    | plan, mockup                                                                            | shell, user menu, theme files                  |
| B1 contract, notes files  | main session      | current       | 2    | `contracts/about.d.ts`, `release-notes/*.json`                                          | `contracts/user.d.ts`                          |
| B2 backend                | implementer-light | haiku/low     | 3    | `backend/src/about/`, `routes/about*`, `app.ts`, `app.spec.ts`, `server.ts`             | `routes/banks.ts`, `fints/embed-product-id.ts` |
| B3 page, menu, notes spec | implementer       | sonnet/medium | 3    | `features/about/`, `app.routes.ts`, `user-menu/`, `api.service.ts`, i18n, notes spec    | approved mockup, `features/settings/`          |
| C1 pipeline               | implementer       | sonnet/medium | 4    | `.github/workflows/`, `Dockerfile`, `scripts/`                                          | `backend/src/about/write-build-info.ts`        |
| C2 docs, skill, versions  | implementer-light | haiku/low     | 4    | `README.md`, `docs/`, `CLAUDE.md`, `.claude/skills/release-notes`, `package.json` files | this plan                                      |
| D checks, push            | main session      | current       | 5    | plan status                                                                             | all diffs                                      |

## Verification

- `pnpm format:fix`, `format:check`, `lint`, `typecheck`, `test`, `build`: all pass without warnings.
- Specs: build info present, missing and malformed; `/api/about` with auth, refused without it, and
  without a user database; the page in all four build states; matching notes files.
- `scripts/release-notes.mjs`: passes for a matching version, fails for a wrong version and for an
  entry missing in one language.
- `pnpm start:local` in the browser: menu item, page in both languages, light and dark, phone width,
  links lead to the right commit, and the version gains `+uncommitted` once a file is changed.
- Local image and one archive built with the release flag: `/api/about` returns version and commit.
- `release.yml` by hand (dry run) on `main`: green, and nothing is published.
