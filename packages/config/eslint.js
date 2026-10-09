import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * The shared ESLint configuration. Each package calls it from its own `eslint.config.js`:
 *
 *   export default config({ tsconfigRootDir: import.meta.dirname });
 *
 * @param {{ tsconfigRootDir: string, react?: boolean }} options
 */
export default function config({ tsconfigRootDir, react = false }) {
  return defineConfig(
    globalIgnores(['dist/', 'coverage/']),
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        globals: react ? globals.browser : globals.node,
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        // NestJS modules are empty classes that carry a decorator.
        '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      },
    },
    {
      // Plain JavaScript configuration files aren't part of a TypeScript project.
      files: ['**/*.js'],
      extends: [tseslint.configs.disableTypeChecked],
    },
    react
      ? [
          {
            files: ['**/*.tsx'],
            extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
          },
        ]
      : [],
  );
}
