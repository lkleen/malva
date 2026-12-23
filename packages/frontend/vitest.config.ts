import { defineConfig } from 'vitest/config';

// Loaded through `runnerConfig` in angular.json. Angular's builder turns isolation off by default,
// which lets spec files in the same worker share globals, modules and the DOM.
export default defineConfig({
  test: {
    isolate: true,
    // Undo stubs and spies before every test, so tests within one file share none either.
    unstubGlobals: true,
    unstubEnvs: true,
    restoreMocks: true,
    // Isolation makes every file load Angular afresh. On a 2-core CI runner the first test of a file
    // can take longer than Vitest's 5 s default, although it needs under a second locally.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
