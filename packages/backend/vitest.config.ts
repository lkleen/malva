import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Restrict discovery to source specs — without this, a stale `dist/` from `pnpm build`
    // (which compiles *.spec.ts to CommonJS *.spec.js since specs aren't excluded from the
    // production tsconfig's `include`) gets picked up too and fails to import under Vitest.
    include: ['src/**/*.spec.ts'],
    // Installs a silent logger before every test; keeps idle connections to test servers open.
    setupFiles: [
      'src/logging/testing/silent-logger.fixture.ts',
      'src/testing/keep-connections.fixture.ts',
    ],
    // Every spec file gets its own context; stubs and spies are undone before every test.
    isolate: true,
    unstubGlobals: true,
    unstubEnvs: true,
    restoreMocks: true,
    // Many specs start in-memory PGlite databases (WebAssembly), which is CPU-bound: on a
    // 2-core CI runner running the spec files in parallel, one start alone can take several
    // seconds, so Vitest's 5 s default fails tests that pass locally.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
