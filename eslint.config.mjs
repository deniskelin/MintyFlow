import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['**/dist/**', '**/generated/**', '**/node_modules/**'] },
  { files: ['e2e/*.spec.mjs'], languageOptions: { globals: { navigator: 'readonly', caches: 'readonly' } } },
  { files: ['**/*.{ts,tsx}'], extends: [js.configs.recommended, tseslint.configs.recommended] },
  {
    files: ['**/*.mjs', 'apps/web/sw.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly', URL: 'readonly', fetch: 'readonly' },
    },
  },
  {
    files: ['apps/web/sw.js'],
    languageOptions: {
      globals: {
        self: 'readonly',
        shell: 'readonly',
        caches: 'readonly',
        Request: 'readonly',
        Response: 'readonly',
        AbortSignal: 'readonly',
      },
    },
  },
);
