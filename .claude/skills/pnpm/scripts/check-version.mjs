#!/usr/bin/env node
// Compares the latest pnpm release with (1) the release this skill was verified against and (2) the
// version the current project pins. Asks the npm registry at most once per interval; the answer is
// cached per user, so all projects share it. Never changes the project and always exits 0: a failed
// check must not block the actual task.
//
// Usage: node check-version.mjs [project-directory] [--force]
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHECK_INTERVAL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const REGISTRY_URL = 'https://registry.npmjs.org/pnpm/latest';
const VERSION = /(\d+)\.(\d+)\.(\d+)/;

const args = process.argv.slice(2);
const force = args.includes('--force');
const projectDir = resolve(args.find((arg) => arg !== '--force') ?? '.');
const skillFile = join(dirname(fileURLToPath(import.meta.url)), '..', 'SKILL.md');
const cacheFile = join(
  process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
  'claude-config',
  'pnpm-latest.json',
);

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function compare(a, b) {
  const [left, right] = [a, b].map((version) => VERSION.exec(version).slice(1).map(Number));
  const index = left.findIndex((part, i) => part !== right[i]);
  return index === -1 ? 0 : left[index] - right[index];
}

async function latestRelease() {
  const stored = readJson(cacheFile);
  const cached = VERSION.test(stored?.version) && stored.checkedAt > 0 ? stored : null;
  const age = cached ? Date.now() - cached.checkedAt : Infinity;
  if (!force && age >= 0 && age < CHECK_INTERVAL_DAYS * DAY_MS) return cached;

  let fresh;
  try {
    const response = await fetch(REGISTRY_URL, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { version } = await response.json();
    if (!VERSION.test(version)) throw new Error('unexpected registry answer');
    fresh = { version, checkedAt: Date.now() };
  } catch (error) {
    console.log(`Could not ask the npm registry (${error.message}).`);
    return cached;
  }
  try {
    // Write and rename, so a parallel session never reads a half-written file.
    mkdirSync(dirname(cacheFile), { recursive: true });
    const temporary = `${cacheFile}.${process.pid}`;
    writeFileSync(temporary, JSON.stringify(fresh));
    renameSync(temporary, cacheFile);
  } catch (error) {
    console.log(`Could not store the result (${error.message}).`);
  }
  return fresh;
}

// The nearest package.json that pins pnpm, from the project directory upwards.
function findPin() {
  for (let dir = projectDir; ; dir = dirname(dir)) {
    const file = join(dir, 'package.json');
    const manifest = existsSync(file) ? readJson(file) : null;
    if (manifest?.packageManager?.startsWith('pnpm@')) {
      return { file, version: manifest.packageManager.slice('pnpm@'.length).split('+')[0] };
    }
    const engine = [manifest?.devEngines?.packageManager].flat().find((e) => e?.name === 'pnpm');
    if (engine?.version) return { file, version: engine.version };
    if (dir === dirname(dir)) return null;
  }
}

const latest = await latestRelease();
if (!latest) {
  console.log('UNKNOWN: latest pnpm release not known; continue with the task.');
} else {
  const checkedOn = new Date(latest.checkedAt).toISOString().slice(0, 10);
  console.log(`Latest pnpm release: ${latest.version} (checked ${checkedOn}).`);

  const verified = /Verified against pnpm (\d+\.\d+\.\d+)/.exec(readFileSync(skillFile, 'utf8'))?.[1];
  if (!verified) console.log('SKILL: no "Verified against pnpm x.y.z" line in SKILL.md.');
  else if (compare(verified, latest.version) < 0) {
    console.log(`SKILL OUTDATED: verified against ${verified}.`);
  } else console.log(`SKILL OK: verified against ${verified}.`);

  const pin = findPin();
  if (!pin) console.log('PROJECT: no pinned pnpm version found.');
  else if (!/^\d+\.\d+\.\d+$/.test(pin.version)) {
    console.log(`PROJECT: ${pin.file} pins "${pin.version}"; compare it by hand.`);
  } else if (compare(pin.version, latest.version) < 0) {
    const kind = pin.version.split('.')[0] === latest.version.split('.')[0] ? 'same major' : 'MAJOR upgrade';
    console.log(`PROJECT OUTDATED: ${pin.file} pins ${pin.version} (${kind}).`);
  } else console.log(`PROJECT OK: pins ${pin.version}.`);
}
