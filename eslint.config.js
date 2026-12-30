import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const boundary = (files, regex) => ({
  files,
  ignores: ['**/*.test.*', '**/__tests__/**'],
  rules: { 'no-restricted-imports': ['error', { patterns: [{ regex }] }] },
});
const ui = '^react(-dom)?(/|$)|/(components|hooks)/|/entrypoints/';

export default tseslint.config(
  { ignores: ['.output/**', '.wxt/**', 'node_modules/**', 'companion/**/target/**', 'companion/src-tauri/binaries/**', 'companion/src-tauri/gen/**', 'companion/dist/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  boundary(['shared/**/*.{ts,tsx}'], '^(@/|~/|wxt/|@tauri-apps/)|/(src|companion)/'),
  boundary(['src/lib/**/*.{ts,tsx}', 'companion/src/lib/**/*.{ts,tsx}'], ui + '|/features/'),
  boundary(['src/features/**/*.{ts,tsx}', 'companion/src/features/**/*.{ts,tsx}'], ui + '(?!lazy-tab/index[.]html[?]raw$)'),
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['**/*.test.ts'],
    languageOptions: { globals: { describe: 'readonly', it: 'readonly', expect: 'readonly' } },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { console: 'readonly', process: 'readonly' } },
  },
);
