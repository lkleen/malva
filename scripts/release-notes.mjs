// Validates the release notes of a version and prints the English ones as the text of the GitHub
// release. release.yml runs it on a tag, before anything is published.
//
// Usage: node scripts/release-notes.mjs <x.y.z>
import { readFileSync } from 'node:fs';

const LANGUAGES = ['en', 'de'];

// The categories in the order a release lists them, with their headings on GitHub.
const HEADINGS = { features: 'Features', changes: 'Changes', bugfixes: 'Bugfixes' };

// Relative to this script, so the working directory does not matter.
function readJson(path) {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
}

// The newest entry of one language, which must be the one of `version`.
function readEntry(language, version) {
  const path = `packages/frontend/src/release-notes/${language}.json`;
  const entries = readJson(`../${path}`);
  if (!Array.isArray(entries)) {
    throw new Error(`${path} does not hold an array`);
  }
  const entry = entries[0];
  if (entry?.version !== version) {
    const found = entry === undefined ? 'the file has no entry' : `it is ${entry.version}`;
    throw new Error(`The first entry of ${path} must be version ${version}, but ${found}`);
  }
  if (typeof entry.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) {
    throw new Error(`${path}: the date of ${version} must be YYYY-MM-DD`);
  }
  const { sections } = entry;
  if (!Array.isArray(sections) || sections.length === 0) {
    throw new Error(`${path}: ${version} needs at least one section`);
  }
  for (const { category, items } of sections) {
    if (!Object.hasOwn(HEADINGS, category)) {
      throw new Error(`${path}: ${version} has the unknown category ${category}`);
    }
    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      !items.every((text) => typeof text === 'string' && text.trim() !== '')
    ) {
      throw new Error(`${path}: ${category} of ${version} needs items, each a non-empty text`);
    }
  }
  return entry;
}

// What both languages must have in common, e.g. `features: 3, bugfixes: 1`.
function outline(entry) {
  return entry.sections.map(({ category, items }) => `${category}: ${items.length}`).join(', ');
}

function releaseNotes(args) {
  const [version] = args;
  if (args.length !== 1 || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Usage: node scripts/release-notes.mjs <x.y.z>');
  }
  const backend = readJson('../packages/backend/package.json');
  if (backend.version !== version) {
    throw new Error(`packages/backend/package.json has version ${backend.version}, not ${version}`);
  }
  const [english, german] = LANGUAGES.map((language) => readEntry(language, version));
  if (english.date !== german.date) {
    throw new Error(`The dates of ${version} differ: ${english.date} (en), ${german.date} (de)`);
  }
  if (outline(english) !== outline(german)) {
    throw new Error(
      `The sections of ${version} differ: ${outline(english)} (en), ${outline(german)} (de)`,
    );
  }
  return english.sections
    .map(({ category, items }) =>
      [`## ${HEADINGS[category]}`, '', ...items.map((text) => `- ${text}`)].join('\n'),
    )
    .join('\n\n');
}

try {
  console.log(releaseNotes(process.argv.slice(2)));
} catch (error) {
  console.error(`release-notes: ${error.message}`);
  process.exitCode = 1;
}
