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
  },
});
