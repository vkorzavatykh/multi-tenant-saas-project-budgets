-- Hand-written (ADR-005). Readiness (/health/ready) checks that the newest migration this build ships is
-- the newest one applied, so app_runtime reads the journal that drizzle's migrator keeps in the drizzle
-- schema. The migrator creates that schema and table before it applies any migration.
GRANT USAGE ON SCHEMA "drizzle" TO "app_runtime";--> statement-breakpoint
GRANT SELECT ON "drizzle"."__drizzle_migrations" TO "app_runtime";
