---
name: vitest
description: Writing, debugging and configuring Vitest unit tests — vitest.config.ts with mandatory isolation (for Angular through runnerConfig in angular.json), tsconfig.spec.json and happy-dom setup, fake timers (when to install them, advancing debounces, firing pending timers before restoring), errors that are logged or swallowed while the test stays green, console output hidden by the agent reporter when an AI agent runs Vitest, automatic cleanup of stubs and spies, shuffled runs, and proving that a test can fail. Use whenever creating or changing a *.spec.ts file, using vi.useFakeTimers or vi.stubGlobal, investigating test log output, or chasing a flaky or order-dependent test.
---

# Vitest

The rules this setup implements (stateless specs, isolation, parallel execution) are in
`unit-testing`; read it before changing a test configuration.

Neighbouring topics: Angular rendering in tests (`TestBed`, `ApplicationRef.tick()`, NG0101) is in
`frontend-angular`, container-backed tests in `testcontainers`, test tasks and Git hooks in
`web-toolchain`.

Verified against Vitest 4.1.11 and Angular 21.2 (2026-12-22). For API details not covered here, read
the docs for the installed version (<https://vitest.dev>) instead of relying on memory.

## 1. Setup

Per-app `tsconfig.spec.json` extends the app tsconfig and adds Vitest globals:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "outDir": "./out-tsc/spec",
    "types": ["vitest/globals", "node"]
  },
  "include": ["src/**/*.spec.ts", "src/**/*.d.ts"]
}
```

- Use `happy-dom` as the DOM implementation for unit tests (lighter than jsdom).
- Test files: `*.spec.ts` co-located next to the source file.

Every package has a `vitest.config.ts` with these settings:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    isolate: true, // every spec file gets its own context
    // Undo stubs and spies before every test.
    unstubGlobals: true,
    unstubEnvs: true,
    restoreMocks: true,
  },
});
```

`restoreMocks` also undoes spies installed in `beforeAll`; install them in `beforeEach` or the test.

**Angular** projects use the `@angular/build:unit-test` builder, which **sets `isolate: false`** and
ignores the config file unless `angular.json` names it. Both options are mandatory:

```json
"test": {
  "builder": "@angular/build:unit-test",
  "options": {
    "tsConfig": "tsconfig.spec.json",
    "runner": "vitest",
    "runnerConfig": "vitest.config.ts"
  }
}
```

The builder manages `include`, `watch` and `projects` itself; leave them out of the config file.

Isolation costs little on a fast machine and more on a small CI runner, because every file loads the
framework afresh: an Angular app with 72 spec files went from 17 s to 18 s locally, but from 56 s to
122 s on GitHub Actions. The first test of a file bears that cost and can exceed Vitest's 5 s
default there, so set `testTimeout` and `hookTimeout` to `30_000` in such projects. Never answer such
a timeout by turning isolation off.

## 2. A green run is not a clean run

A logged error does not fail a test. Before reporting a run as clean, read its console output.

**When an AI agent runs Vitest, that output is hidden.** Vitest detects agents through environment
variables such as `CLAUDECODE` and `AI_AGENT` and switches to the `agent` reporter (called
`minimal` in Vitest 5), which drops the console output of passing tests. Finding no error in such a
log proves nothing. Ask for the default reporter whenever the output matters:

```sh
vitest run --reporter=default
ng test --watch=false --reporters=default   # Angular's unit-test builder
```

Turborepo's strict env mode does not pass these variables on, so `turbo run test` shows the output
while the same test run directly does not. If an error seems to come and go between two ways of
running a test, compare the reporters before calling it flaky.

Turborepo also replays cached logs. After changing something it does not track, such as a
reinstalled `node_modules`, use `--force` to really run the tests.

## 3. Fake timers

Use them for code that waits (debounce, polling, timeouts): the test controls the clock, so it is
fast and "not yet" can be asserted exactly.

```ts
beforeEach(() => {
  vi.useFakeTimers(); // before the code under test starts its first timer
});

afterEach(() => {
  try {
    vi.runOnlyPendingTimers(); // surfaces errors waiting in a timer
  } finally {
    vi.useRealTimers();
  }
});

it('updates 300 ms after the last change', () => {
  change('rewe');
  vi.advanceTimersByTime(299);
  expect(result()).toBe('old');
  vi.advanceTimersByTime(1);
  expect(result()).toBe('new');
});
```

- **Install them first.** A timer started on the real clock stays there. RxJS `debounceTime` reuses
  the timer of its first emission, so faking after creating the component is too late.
- **Fire pending timers before `vi.useRealTimers()`**, which discards them. Libraries report errors
  through a timer: RxJS rethrows an error from a `subscribe` callback inside `setTimeout`. With
  fake timers that throw never happens and the test passes. Use `runOnlyPendingTimers()`, not
  `runAllTimers()`, which loops on intervals. Keep the `finally`, or a throw leaves the fake clock
  installed for the next test.
- Use the `…Async` variants (`advanceTimersByTimeAsync`) when promises must settle between timers.
- Fake only what the test needs. For a fixed "today", `vi.useFakeTimers({ toFake: ['Date'] })`
  leaves timers alone. Faking everything also freezes the timers a framework uses to schedule its
  own work, so waiting for it (e.g. Angular's `whenStable()`) can hang.

## 4. State between tests

`isolate: true` separates files; the three cleanup options separate tests within a file. They do not
cover fake timers (section 3), DOM nodes or storage entries: undo those in `afterEach`.

Run a suite in random order to find tests that depend on each other:

```sh
vitest run --sequence.shuffle.files --sequence.shuffle.tests
```

`ng test` has no such flag. Pass a temporary config with
`sequence: { shuffle: { files: true, tests: true } }` through `--runner-config`.

## 5. Prove that a test can fail

When a test or guard is added for a bug, run it once without the fix and watch it fail for the
expected reason, then apply the fix. The same goes for diagnostics: before trusting a count of zero,
check that the method finds a known occurrence.

Fix the cause of a logged error. Do not silence it with a `console.error` mock or `onConsoleLog`
unless the error is what the test expects; then assert on it.
