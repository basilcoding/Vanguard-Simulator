import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/*.cjs', '**/*.mjs'],
  },
  {
    files: ['packages/**/*.ts', 'apps/**/*.ts', 'apps/**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['packages/engine/src/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Math.random is banned in packages/engine; use deterministic mulberry32 RNG.',
        },
        {
          object: 'Date',
          property: 'now',
          message: 'Date.now is banned in packages/engine for deterministic replay.',
        },
        {
          object: 'crypto',
          property: 'randomUUID',
          message: 'crypto.randomUUID is banned in packages/engine.',
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Network calls are banned in packages/engine.' },
        { name: 'window', message: 'Browser globals are banned in packages/engine.' },
        { name: 'document', message: 'DOM globals are banned in packages/engine.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date']",
          message: 'new Date() is banned in packages/engine for deterministic replay.',
        },
      ],
    },
  },
);
