import config from '@project-budgets/config/eslint';

export default [
  ...config({ tsconfigRootDir: import.meta.dirname, react: true }),
  {
    // shadcn/ui components, added by its CLI and changed only by Prettier, so a later `shadcn add` or
    // update diffs cleanly. They export variants next to components and use a few patterns of their own.
    files: ['src/components/ui/**'],
    rules: {
      'react-refresh/only-export-components': 'off',
      '@typescript-eslint/array-type': 'off',
      '@typescript-eslint/no-unnecessary-condition': 'off',
    },
  },
];
