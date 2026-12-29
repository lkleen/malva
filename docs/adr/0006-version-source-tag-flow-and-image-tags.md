# 0006. Version source, tag-driven releases and image tags

## Status

Accepted

## Context

`release.yml` already builds images, archives and a GitHub release when a tag is pushed, but no tag
had been pushed, and nothing said how a release is cut, what its release notes say or which version
the running app reports. Users need to know which Malva they run and what changed, and the image tags
must say clearly which image is the newest release and which follows `main`.

## Decision Drivers

1. One version that is the same in the tag, the image, the archives and the running app.
2. A release cannot be published with a wrong tag, a missing version bump or missing notes.
3. Releases are cut by a person who confirms each step; CI only validates and publishes.
4. `latest` means the newest release, so a user who pulls it gets a release and not a moving build.
5. The running app can read its version at runtime without calling out to the network.

## Considered Options

- **Version in `packages/backend/package.json`** (chosen). The backend already reads it at runtime
  for the FinTS product version, and it is in both the image and the archives.
- A version in the git tag only. Rejected: the image has no `.git`, so the running app could not
  read it, and the app would need git at runtime.
- A separate `VERSION` file or the root `package.json`. Rejected: one more file to keep in step with
  the backend, which already carries the version.
- CI creates the tag after a version bump on `main`. Rejected: a release then starts without a
  person confirming the version and the notes.
- Tags with a `v` prefix. Rejected: the existing tag trigger already matches `x.y.z`.
- `latest` follows `main`. Rejected: a user who pulls `latest` would get unreleased code. `main` is
  published as `edge` instead, a common convention (Alpine uses it for its development branch).
- Letting `metadata-action` add `latest` to semver tags by itself. Rejected: it would contradict the
  tag rules above, so `flavor: latest=false` is set and `latest` is added explicitly.
- Pre-releases (`-rc.1`), a check for newer versions and automatic version bumps. Not included for
  now; a check would have Malva call out to GitHub.

## Decision

Releases are tags `x.y.z` (no `v`) cut locally with `claude --agent create-tag`, which picks the
version, writes the notes in both languages, bumps `packages/backend/package.json`, commits, tags and
pushes, each step confirmed. `release.yml` checks that the tag, the backend version and the newest
entry in both notes files agree and that the commit is on `main`, before it publishes. Images get
`<version>`, `<major>.<minor>` and `latest` for a release, and `edge` and `sha-<commit>` for a push to
`main`, so `latest` is always the newest release.

## Consequences

- **Positive:** one version source; a bad tag stops before anything is published; users who pull
  `latest` get a release.
- **Negative:** a release needs a person at a terminal, and anyone who wanted `latest` to follow
  `main` must switch to `edge`.
- **Neutral:** the other package versions are `0.0.0` and unused; the About page shows a four-part
  display version, which is not used for tags or SemVer.

## Related

- `docs/plans/20261228-releases-about-page-*.md`
- `docs/architecture.md#release-packaging`
- `README.md`, "Releases"
- `release-notes` skill and `next-tag` skill
