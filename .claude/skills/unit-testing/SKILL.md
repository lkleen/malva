---
name: unit-testing
description: Rules for setting up a unit testing framework and for stateless tests, independent of the framework — every spec file runs in its own isolated context, isolation is always switched on explicitly (Angular's builder turns it off), automatic cleanup of stubs and spies, tests that pass alone and in any order, what may run in parallel, shared expensive fixtures, and how to prove isolation with probe specs and a shuffled run. Use whenever setting up, configuring or upgrading a test runner, adding a package with tests, reviewing test configuration, speeding up a test suite, or investigating a flaky or order-dependent test.
---

# Unit Testing

How a test framework must be set up in every project. The concrete Vitest configuration is in the
`vitest` skill, container-backed integration tests are in `testcontainers`.

## 1. Every spec is stateless

**A spec file must never see anything another spec file did.** Each one runs in its own context:
globals, modules, DOM, storage, clock and environment variables.

- **Isolation is always on, and always written down in the project's config.** Do not rely on the
  default: a wrapper around the runner can change it. Angular's unit-test builder does, only to
  behave like Karma. **Angular projects must always set `isolate: true`** (see `vitest`).
- Never turn isolation off for speed or for compatibility with an older runner. If a suite is slow,
  measure it, then split large files or cut expensive setup.
- After upgrading the runner or its wrapper, check again that isolation is still in effect
  (section 4).

## 2. Every test is stateless

Isolation separates files, not the tests within a file. Each test must pass alone and in any order:

- Create the state in the test or in `beforeEach`, never in an earlier test.
- Let the runner undo stubs, spies and environment changes before every test, through its config
  rather than by remembering it in each file.
- Undo by hand what the runner does not cover: fake timers, DOM nodes, storage, open handles.
- `beforeAll` is only for a fixture too expensive to build per test (e.g. a database). Tests must
  either only read it or reset it in `beforeEach`. Never install a spy, stub or fake clock there.

## 3. Parallel execution

- **Spec files run in parallel**; isolation makes that safe on any number of workers.
- **Tests within a file run one after another.** They share a document, a clock and framework state
  such as Angular's `TestBed`. Concurrent tests are only for pure functions that touch no globals.
- To speed up a slow file, split it. Workers cannot share the work of a single file.
- Isolation does not cover the outside world. Anything outside the process needs a name of its own
  per file: temporary directories (`mkdtemp`), ports (`0`), database names.

## 4. Prove it

Do this when setting up a runner and after upgrading it:

1. **Probe isolation.** Write two temporary specs with the same content: assert that a global, a DOM
   node, a class on `<html>` and the fake clock are all absent, then leave each of them behind. Run
   both **on a single worker**, since separate workers hide the problem. Both must pass. Run them
   once with isolation off as well: one must fail, or the probe proves nothing. Delete them.
2. **Shuffle.** Run the whole suite in random order, files and tests. A failure is a test that
   depends on another: fix the test, never the order.
