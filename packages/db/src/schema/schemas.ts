import { pgRole, pgSchema } from 'drizzle-orm/pg-core';

/** Domain tables. */
export const app = pgSchema('app');

/** Better Auth's tables (ADR-008). */
export const auth = pgSchema('auth');

/** pg-boss's tables (ADR-004), installed by app_owner through a migration once the spike confirms it. */
export const pgboss = pgSchema('pgboss');

/**
 * The role the API and the worker connect as. It is created by the PostgreSQL init script
 * (docker/initdb/10-roles.sh), not by migrations: app_owner can't create roles.
 */
export const appRuntime = pgRole('app_runtime').existing();

/** The role that owns the schema and runs the migrations, created by the same init script (ADR-007). */
export const appOwner = pgRole('app_owner').existing();
