---
name: release-notes
description: Writes end-user release notes from git tag and commit messages alone, never from source code or diffs, into the files the project keeps them in (e.g. one JSON file per app language, or CHANGELOG.md). Covers which commits count as user-facing, how to word a bullet, translations, and writing the entry for a release before its tag exists. Use when cutting a release (the create-tag agent applies it), or when the user asks to write, refresh, translate, backfill or rebuild release notes, a changelog or a "What's new" page.
---

# Release Notes

Write the text people read to find out what changed in the product. The readers use the product;
they don't read its code. The notes are neither a commit log nor the tag message, which is
written for developers.

## 1. Project settings

Look for a `## Releases` section in the project's `CLAUDE.md` and the files it points to. It holds
what differs between projects:

```markdown
## Releases

- **Release notes:** `packages/frontend/public/assets/release-notes/{en,de}.json`
- **Languages:** English (written first), German (translated; tone as in `assets/i18n/de.json`)
- **Entry format:** `{ "version", "date", "highlights": string[] }`, newest first
- **Audience:** visitors of the public site
- **Format command:** `pnpm format:fix`
- **Version files:** none
```

If the section is missing, take the settings from the release notes files that already exist, and
say what you inferred. If there are no such files either, ask where the notes should go, in which
languages, and who reads them. The default is a `CHANGELOG.md` in English with one
`## <version> - <date>` heading per release. Offer to save the answers as a `## Releases` section.

The existing files, and the code that reads them, define the entry format. Never add, rename or
drop a field as part of writing notes.

## 2. Sources: git metadata only

Work from tags and commit messages. **Never open source code or diffs to find out what changed.**
What a commit means to a user is stated in its message or not at all; reading the code leads to
notes about the implementation. If a message is ambiguous, judge it by its own wording and name
that commit in your report.

Two things you may read besides commit messages: the release notes files themselves, and the
project's translation files, for the names the UI uses.

## 3. Which releases to write

Write the entries that are missing. **Leave existing entries exactly as they are**: they have been
published, and may have been corrected by hand. Rewrite one only if the user asks for it, and
rebuild the whole file only if the user asks for exactly that.

List the tags with their dates:

```sh
git for-each-ref --format '%(refname:short) %(creatordate:short)' refs/tags
```

Order them by semantic version, numerically (`0.0.10` comes after `0.0.9`), not by date or
alphabet. Ignore tags that aren't versions.

- **Range:** a release covers the commits since the previous release. For the first release that
  is the whole history: write one bullet per capability the product has, not one per commit.
- **Pre-releases** (`1.3.0-rc.1`) get no entry of their own by default. The final release covers
  everything since the previous final release.

```sh
git log --no-merges --reverse <previous-tag>..<tag> --format='--- %h ---%n%B'
```

### Pending release

When the tag doesn't exist yet, the caller supplies the version and the date. The range is then
`<previous-tag>..HEAD`. Writing the notes before tagging lets the tagged commit contain its own
notes. Don't guess the version; if it's missing, ask, or suggest the `next-tag` skill.

## 4. Which commits count

Decide from what the commit message says, not from its prefix alone: a `feat:` can be internal and
a `perf:` can be very noticeable.

- **Keep:** new features, fixes to behaviour or appearance, UI changes, speed or reliability
  a user would notice, security fixes that affect users.
- **Drop:** CI and deployment, infrastructure, docs, tests, refactoring without a visible effect,
  routine dependency updates, tooling (including AI assistant config), and earlier
  release-notes commits.
- **Drop fixes to unreleased work:** if a feature and the fix for it are in the same range, no
  user ever saw the bug. Describe the feature as it is now.
- A commit that was reverted within the range is dropped together with its revert.
- From a mixed commit, keep only the user-facing part.

A release with no user-facing commits gets **no entry**. Don't fill it with "various improvements".

## 5. Writing the bullets

One bullet per change a user would notice; combine commits that belong to the same change. Order
them as the commits appear, oldest first, unless the project's format has categories.

- Say what the user can now do, or what no longer goes wrong, not how it was built.
  - Good: "Fixed the diesel button being cut off on small screens."
  - Bad: "Added `overflow: hidden` to the fuel toggle's host element."
- Usually one sentence. Use the names the UI uses.
- Leave out commit hashes, file, class and table names, issue and PR numbers, and people's names.
- Never include secrets, hostnames or internal URLs, even if a commit message does.
- For a security fix, say that it was fixed, not how it could be exploited.
- Claim no more than the message does. "Faster" needs a commit that says so.

## 6. Translations

Write the first language, then translate those bullets into the others: same releases, same bullets,
same order. Don't go back to the commits for the second language, or the versions drift apart.

Translate freely enough to sound natural, matching the tone and form of address of the app's own
translation file. Versions and dates are the same in every language.

## 7. Finish

1. Run the project's format command on the files you changed.
2. Check with `git diff` that only the intended entries changed, that JSON files parse, and that
   every language has the same versions with the same number of bullets.
3. Don't stage or commit. The caller or the user does that.
4. Report the releases written with their commit ranges, the commits you dropped and why, releases
   skipped for having nothing user-facing, and the file paths.
