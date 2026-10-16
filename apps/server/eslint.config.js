import config from '@project-budgets/config/eslint';

export default [
  ...config({ tsconfigRootDir: import.meta.dirname }),
  {
    // Repositories take the request's or job's transaction from TenantContext, never the pool or the
    // database itself, so every query runs inside the tenant context (ADR-006).
    files: ['src/**/*.repository.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'pg', message: 'Use the transaction from TenantContext.' }],
          patterns: [
            {
              group: ['**/database/database.module.js'],
              message: 'Use the transaction from TenantContext, not the pool or the database.',
            },
          ],
        },
      ],
    },
  },
];
