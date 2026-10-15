import config from '@project-budgets/config/eslint';

export default [
  ...config({ tsconfigRootDir: import.meta.dirname }),
  // Generated from the API's OpenAPI document by `turbo run generate`.
  { ignores: ['src/generated/'] },
];
