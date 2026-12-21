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
      // core.md: always annotate types, even inferable ones — so readers need no extra hop and a
      // type cannot change unintentionally.
      '@typescript-eslint/no-inferrable-types': 'off',
      // With the annotation required above, type arguments belong on the annotation, not on the
      // constructor: `const m: Map<K, V> = new Map()`.
      '@typescript-eslint/consistent-generic-constructors': ['error', 'type-annotation'],
      // core.md: every variable carries an explicit type annotation. Exempt: for…of / for…in
      // variables (TypeScript cannot annotate them), function expressions (their signature is
      // written on the function), and declarations that are themselves the source of their type —
      // `*Schema` constants (zod; types derive via z.infer) and `as const` literals — because
      // annotating those would restate every field (DRY/SPOT).
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "VariableDeclarator[id.type='Identifier']:not([id.typeAnnotation])" +
            ":not([init.type='ArrowFunctionExpression']):not([init.type='FunctionExpression'])" +
            ':not(ForOfStatement > VariableDeclaration > VariableDeclarator)' +
            ':not(ForInStatement > VariableDeclaration > VariableDeclarator)' +
            ':not([id.name=/Schema$/])' +
            ":not([init.type='TSAsExpression'][init.typeAnnotation.typeName.name='const'])",
          message: 'Annotate the variable with its type, even when it could be inferred (core.md).',
        },
      ],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.spec.ts'],
    rules: {
      'no-console': 'error',
    },
  },
);
