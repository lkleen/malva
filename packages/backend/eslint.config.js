// @ts-check
const eslint = require('@eslint/js');
const tseslint = require('typescript-eslint');

module.exports = tseslint.config(
  {
    ignores: ['dist/**'],
  },
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommended,
      ...tseslint.configs.stylistic,
    ],
    rules: {
      '@typescript-eslint/max-params': ['error', { max: 3 }],
      // Annotations are wanted even where the type could be inferred.
      '@typescript-eslint/no-inferrable-types': 'off',
      // The app logs through `src/logging/logger.ts`, which redacts secrets and banking data.
      'no-console': 'error',
    },
  },
  {
    // Build scripts: they talk to the person or CI job running them.
    files: ['src/fints/embed-product-id.ts', 'src/demo/generator/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
);
