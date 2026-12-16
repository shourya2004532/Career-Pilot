import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'src/generated', 'eslint.config.js'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { project: './tsconfig.test.json', tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/require-await': 'off',
      'no-control-regex': 'off',
      // Nest passes decorated methods by reference on purpose.
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    // Supertest bodies are untyped JSON; the assertions are what checks them.
    files: ['test/**/*.ts'],
    rules: Object.fromEntries(['assignment', 'member-access', 'argument', 'return', 'call'].map((r) => [`@typescript-eslint/no-unsafe-${r}`, 'off'])),
  },
);
