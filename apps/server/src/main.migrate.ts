// The one-off migrate task: applies the migrations as app_owner, then exits (ADR-005). It runs from the
// same image as the API and the worker, so it always ships the migrations that code expects.
import { runMigrations } from '@project-budgets/db';
import { requiredEnv } from './config.js';

await runMigrations(requiredEnv('MIGRATION_DATABASE_URL'));
console.log('Migrations applied');
