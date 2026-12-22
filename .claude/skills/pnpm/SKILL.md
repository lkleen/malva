---
name: pnpm
description: Using pnpm in a workspace — the latest pnpm release as the standard, a version check that suggests upgrading outdated projects, differences to pnpm 10 and 11, pinning and upgrading pnpm, pnpm-workspace.yaml vs .npmrc vs package.json, the workspace and catalog protocols, adding / updating / removing dependencies, --filter selectors, lockfile rules and merge conflicts, approving dependency build scripts (allowBuilds / onlyBuiltDependencies), supply-chain settings (minimumReleaseAge, trustPolicy), overrides, audit fixes, patches, peer dependency problems, pnpm deploy and ERR_PNPM_* errors. Use whenever changing dependencies, pnpm-workspace.yaml, .npmrc, pnpm-lock.yaml or the pinned pnpm version, or when a pnpm command fails.
---

# pnpm

How to use pnpm itself. Neighbouring topics: root scripts, Turborepo and Git hooks are in
`web-toolchain`, Dockerfiles in `container-image`, the CI workflow in `github-actions`.

Verified against pnpm 12.30.1 (2026-12-22). Everything below describes that version unless it names
an older one.

## 1. Check the version first

Run this once per session, from the project, before anything else in this skill:

```sh
node "${CLAUDE_SKILL_DIR}/scripts/check-version.mjs"
```

(`${CLAUDE_SKILL_DIR}` is the directory of this file.) It asks the npm registry at most every
7 days, shares the answer between projects and changes nothing in the project.

- **`PROJECT OUTDATED`**: finish the task with the pinned version, then suggest the upgrade to the
  user once: pinned version, latest version, whether it is a major upgrade, and what it involves
  (section 10). If the outdated version is what causes the problem, say so right away. Never upgrade
  without the user's agreement.
- **`SKILL OUTDATED`**: tell the user, and treat this skill's statements about defaults and new
  settings as possibly stale. Offer to update it as described in section 12.
- **`UNKNOWN`** or a failed check: carry on.

New projects start on the latest release. In an existing project, write settings for the version it
**pins** (`packageManager` or `devEngines.packageManager` in the root `package.json`): pnpm runs that
version, not the installed one, and names and defaults differ between majors:

| | pnpm 10 | pnpm 11 and 12 |
| --- | --- | --- |
| Settings in `package.json` under `pnpm` | read | **ignored** — use `pnpm-workspace.yaml` |
| Non-auth settings in `.npmrc` | read | **ignored** — use `pnpm-workspace.yaml` |
| Allowing build scripts | `onlyBuiltDependencies`; `allowBuilds` from 10.26 | `allowBuilds` only |
| Unapproved build script | warning (`strictDepBuilds: false`) | install fails (`strictDepBuilds: true`) |
| `minimumReleaseAge` | from 10.16, default `0` | default `1440` (one day) |
| `trustPolicy` | from 10.21, default `off` | default `off` |
| `blockExoticSubdeps` | from 10.26, default `false` | default `true` |
| `verifyDepsBeforeRun` | default `false` | default `install` |
| Reaction to a different pnpm version | `managePackageManagerVersions` | `pmOnFail` |
| Environment variables | `npm_config_*` | `pnpm_config_*` |
| `pnpm ci`, `pnpm clean`, `pnpm peers check`, `pnx` | not available | available |

pnpm 12 additionally **fails** on settings it does not recognize in `pnpm-workspace.yaml` when the
project pins a matching version; 11 only warns. Never add a setting "just in case".

Look up anything not covered here in the docs of the pinned major, not from memory (section 11).

## 2. Where configuration goes

- **`pnpm-workspace.yaml`** (root): workspace packages and every pnpm setting, in camelCase. Use it
  on pnpm 10 too, so an upgrade has nothing to move. pnpm 10 also accepts kebab-case keys there;
  pnpm 11 silently ignores them.
- **`.npmrc`**: only registry, auth, TLS and proxy settings. The committed file names the registry
  (`@scope:registry=https://…`) but holds no credentials, not even as `${NPM_TOKEN}`: since 10.34.2
  pnpm doesn't expand variables there. Tokens go in the user-level `~/.npmrc` (where `${NPM_TOKEN}`
  works) or are set in CI with `pnpm config set "//<registry>/:_authToken" "$NPM_TOKEN"`.
- **`package.json`**: dependencies, scripts, the pnpm pin. No `pnpm` field.

## 3. Workspace packages

```yaml
# pnpm-workspace.yaml
packages:
  - 'packages/*'
```

- Depend on a workspace package with `"@<project>/shared": "workspace:*"`. The protocol guarantees
  the local package is used; a plain version range is installed from the registry by default.
- Each package declares everything it imports in its own `package.json`. An import that works only
  because of hoisting is a bug: add the dependency, don't set `shamefullyHoist`.
- Repo-wide tools (Turborepo, Prettier, ESLint) are `devDependencies` of the root: `pnpm add -Dw <pkg>`.

### Catalogs

When several packages use the same dependency, define its version once:

```yaml
catalog:
  zod: ^4.1.0
```

```json
"dependencies": { "zod": "catalog:" }
```

- Add with `pnpm add --save-catalog <pkg>` (from 10.12.1). `pnpm update` rewrites the catalog entry,
  not the `package.json` files.
- Named catalogs (`catalogs.<name>`, used as `catalog:<name>`) are for running two versions side by
  side during a migration, not for grouping.
- Follow what the project already does; propose moving an existing workspace to catalogs instead of
  doing it as part of another change.

## 4. Changing dependencies

| Task | Command |
| --- | --- |
| Add to one package | `pnpm --filter <pkg> add <dep>` (`-D` for dev) |
| Remove | `pnpm --filter <pkg> remove <dep>` |
| Show outdated | `pnpm outdated -r` |
| Update within the declared ranges | `pnpm update -r <dep>` |
| Update across majors | `pnpm update -r --latest <dep>` |
| Find out why something is installed | `pnpm why -r <dep>` |
| Collapse duplicate versions | `pnpm dedupe` (`--check` only reports) |
| Run a tool without installing it | `pnpm dlx <pkg>@<version>` |
| Run an installed tool | `pnpm exec <bin>` |

- Change dependencies with these commands, so manifest and lockfile move together. After editing a
  manifest or `pnpm-workspace.yaml` by hand, run `pnpm install`.
- Name the dependency when updating. A bare `pnpm update` touches everything, including transitive
  versions; do that only when asked.
- Never mix in `npm` or `yarn`; don't leave a `package-lock.json` or `yarn.lock` behind.
- pnpm rejects or misreads `--flag value` for booleans; write `--flag=false` or `--no-flag`.

## 5. Selecting packages with `--filter`

| Selector | Selects |
| --- | --- |
| `@scope/api` | that package |
| `@scope/api...` | the package and its dependencies |
| `@scope/api^...` | only its dependencies |
| `...@scope/api` | the package and its dependents |
| `"./packages/**"` | packages below a directory |
| `"...[origin/main]"` | packages changed since `origin/main`, and their dependents |
| `"!@scope/api"` | everything except the package |

- Quote selectors that contain `*`, `!`, `[`, `{` or `^`: zsh expands them otherwise.
- A filter that matches nothing succeeds silently. In scripts and CI add `--fail-if-no-match`.
- `pnpm <name>` runs a built-in command when one has that name. For a script whose name may
  collide (`deploy`, `clean`, `audit`), write `pnpm run <name>`.

## 6. Lockfile

- Commit `pnpm-lock.yaml`. Never edit it by hand and never delete it to fix a problem: that
  re-resolves every dependency.
- CI installs with `--frozen-lockfile` (the default when CI is detected). If it reports an outdated
  lockfile, run `pnpm install` locally and commit the result; don't pass `--no-frozen-lockfile` in CI.
- **Merge conflict**: run `pnpm install`; pnpm merges both sides. Review the diff before committing.
  Resolve conflicts in the manifests first.
- An unexpectedly large lockfile diff usually comes from a different pnpm version or a broad update.
  Find the cause before committing.

## 7. Build scripts of dependencies

pnpm does not run `preinstall` / `install` / `postinstall` of dependencies unless they are allowed.

```yaml
allowBuilds:
  esbuild: true
  core-js: false     # reviewed, not needed
```

Projects pinned below 10.26 don't know `allowBuilds`; there it is a list, `onlyBuiltDependencies`.
pnpm 11 removed that list.

- Allow a package only when it needs the script (native binaries, for example), and say which
  packages you allowed. Ask the user before allowing an unfamiliar one.
- `pnpm ignored-builds` lists what was skipped; `pnpm approve-builds esbuild '!core-js'` allows and
  denies by name. On pnpm 10 that command is only interactive: edit the setting, run `pnpm install`,
  then `pnpm rebuild <pkg>` if it is still unbuilt.
- An install writes undecided packages into `allowBuilds` with a placeholder; replace each
  with `true` or `false` before committing.
- Never set `dangerouslyAllowAllBuilds`, and don't turn off `strictDepBuilds` to get past
  `ERR_PNPM_IGNORED_BUILDS`.

## 8. Supply chain

- Keep the defaults: `minimumReleaseAge: 1440`, `blockExoticSubdeps: true`, `strictDepBuilds: true`.
  Projects still on pnpm 10 have them off; set there what the pinned version knows:

  ```yaml
  minimumReleaseAge: 1440   # minutes; from 10.16
  blockExoticSubdeps: true  # from 10.26
  strictDepBuilds: true     # from 10.3
  ```

- `minimumReleaseAge` can hold back a version published today. Wait or take the previous version. For
  an urgent security fix, exclude exactly that version (`minimumReleaseAgeExclude: ['pkg@1.2.3']`,
  exact versions from 10.19) with a comment, not the whole package.
- `trustPolicy: no-downgrade` rejects versions with weaker publishing evidence than earlier ones. It
  is stricter and may need exceptions, so enable it only when the user wants it.
- `ERR_PNPM_TARBALL_INTEGRITY` means the download differs from the lockfile. Investigate; don't
  bypass it with `--update-checksums`.

### Vulnerabilities

1. `pnpm audit --prod` shows what ships; `pnpm why -r <pkg>` shows who brings it in.
2. Prefer updating the direct dependency that pulls in the vulnerable version.
3. Otherwise add an override limited to the vulnerable range, with a comment giving the reason:

   ```yaml
   overrides:
     'undici@>=7.0.0 <7.30.1': '^7.30.1'
   ```

   `pnpm audit --fix` generates such entries; review them. Remove an override once no dependency
   needs it.

## 9. Overrides, patches and peers

- **Overrides** apply to the whole workspace and are only read at the root. Limit them by range
  (`pkg@<2`) or by parent (`parent>pkg`), and keep them inside the major the consumer expects.
- **Missing dependency in a third-party manifest**: use `packageExtensions`, not a patch.
- **Patching code**: `pnpm patch <pkg>@<version>`, edit the directory it prints, then
  `pnpm patch-commit <dir>`. Commit `patches/` and the `patchedDependencies` entry. A last resort:
  link the upstream issue in a comment.
- **Peer dependency warnings**: fix the versions first. `pnpm peers check` lists the problems.
  Widen a range only when the combination is known to work, with an override such as
  `'react-dom>react:peer': '^18.0.0 || ^19.0.0'`. `peerDependencyRules` is deprecated; use it only on
  pnpm 10.

## 10. Deploy and upgrades

**`pnpm deploy`** — `pnpm --filter=<pkg> --prod deploy <dir>` copies one package with its production
dependencies, including workspace packages, into a self-contained directory. Build first.
Versions before 12.2 need `injectWorkspacePackages: true` in `pnpm-workspace.yaml`, or `--legacy`.

**Upgrading pnpm** is a change of its own, never a side effect of another task. The pin, CI and
Docker images move together.

- Within a major: `pnpm self-update <version>` in the root updates the pin. Then run `pnpm install`.
- `self-update` refuses a release younger than a day; take the previous one or wait.
- **10 → 12** (go straight to the latest): run the codemod (`pnpm dlx codemod run pnpm-v10-to-v11`), which moves settings
  into `pnpm-workspace.yaml` and converts `onlyBuiltDependencies` to `allowBuilds`. Then handle by
  hand: `npm_config_*` variables in CI and Docker, CVE IDs in the audit ignore list (now GHSA IDs),
  Dockerfiles that don't copy `pnpm-workspace.yaml`, and scripts named `clean`, `setup`, `deploy`
  or `rebuild`, which now shadow the built-in commands. Continue with the next step.
- **11 → 12**: `pnpm self-update 12`, then fix every setting it reports as unrecognized. Read the
  behaviour changes in `migration-v11.md`.
- CI and Docker need the pnpm 12 setup from `github-actions` and `container-image`: older actions and
  Corepack-based images don't fit it.
- Finish with a clean install, `pnpm check` and a build, and read the lockfile diff.

## 11. Errors and docs

| Error | Fix |
| --- | --- |
| `ERR_PNPM_OUTDATED_LOCKFILE` | manifest and lockfile disagree: `pnpm install`, commit the lockfile |
| `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` | `overrides`, catalogs or patches changed: `pnpm install`, commit |
| `ERR_PNPM_IGNORED_BUILDS` | decide on the listed packages in `allowBuilds` (section 7) |
| `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND` | wrong name, or the directory isn't matched by `packages` |
| `ERR_PNPM_NO_MATCHING_VERSION_INSIDE_WORKSPACE` | the `workspace:` range doesn't match; use `workspace:*` |
| `ERR_PNPM_PEER_DEP_ISSUES` | align the peer versions (section 9) |
| `ERR_PNPM_UNRECOGNIZED_WORKSPACE_SETTINGS` | setting removed or misspelled; see the migration guide |

Read the docs of the pinned version, not of `main`, which describes unreleased changes too:

- **pnpm 12**: `https://raw.githubusercontent.com/pnpm/pnpm/v<version>/pnpm/docs/<page>.md`. Early
  12.x tags don't contain the docs (12.8.1 doesn't, 12.20.0 does). On a 404 use `main` instead of the
  tag and check the "Added in" / "Since" notes against the pinned version.
- **pnpm 10 and 11**:
  `https://raw.githubusercontent.com/pnpm/pnpm.io/main/versioned_docs/version-<10|11>.x/<page>.md`

Useful pages: `settings` (in 11 and 12 an index of `settings/build`, `settings/dependency-resolution`,
`settings/peer-dependencies` and others), `cli/<command>`, `workspaces`, `catalogs`, `filtering`,
`supply-chain-security`, `docker`, `continuous-integration`, `errors`, `migration` (10 → 11) and
`migration-v11` (11 → 12).

## 12. Keeping this skill current

When the check reports `SKILL OUTDATED` and the user agrees to the update:

1. Work in `claude-config/skills/pnpm`, never in a project's copy.
2. Fetch the docs at the release tags and see what changed. `OLD` is the version in the "Verified
   against" line, `NEW` the latest release from the check, never `main`. Clone into a temporary
   directory, not into the repository:

   ```sh
   OLD=<x.y.z> NEW=<x.y.z>; cd "$(mktemp -d)"
   git clone -q --depth 1 --branch "v$NEW" --filter=blob:none --sparse https://github.com/pnpm/pnpm.git .
   git sparse-checkout set pnpm/docs
   git fetch -q --depth 1 origin tag "v$OLD"
   git diff --stat "v$OLD" "v$NEW" -- pnpm/docs    # then read the diff of the relevant pages
   ```

   Read in full, at `v$NEW`, every page this skill relies on that changed (the list in section 11).
   If the tag has no `pnpm/docs`, say so and look for where the docs moved; don't update from memory.
   Read the release notes in between as well (https://github.com/pnpm/pnpm/releases) and, for a new
   major, its migration page.
3. Change what they affect: the table in section 1, defaults, deprecated or removed settings, the
   docs links. For a new major, move the examples to it and keep the older versions as exceptions.
4. Check the other skills that contain pnpm instructions (`web-toolchain`, `container-image`,
   `github-actions`; `grep -rl pnpm skills`) for the same changes.
5. Only then update the version and date in the "Verified against" line. Changing the line without
   reading the docs of that version defeats the check.
6. Remind the user to re-run `copy-skills` for the projects that use copies.
