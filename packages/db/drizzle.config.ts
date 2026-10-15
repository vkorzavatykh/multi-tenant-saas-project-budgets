import { defineConfig } from 'drizzle-kit';

// Generation only: `pnpm db:generate` writes SQL to migrations/, which is reviewed and extended by
// hand before it's committed (ADR-005). Migrations are applied by src/migrate.ts as app_owner.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  schemaFilter: ['app', 'auth', 'pgboss'],
  entities: {
    roles: true,
  },
});
