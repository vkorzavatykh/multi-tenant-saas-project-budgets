ALTER TABLE "app"."rates" DROP CONSTRAINT "rates_scope_effective_from_unique";--> statement-breakpoint
ALTER TABLE "app"."rates" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."project_totals" ADD COLUMN "stale_since" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "rates_scope_effective_from_unique" ON "app"."rates" USING btree ("organisation_id","person_id",coalesce("project_id", '00000000-0000-0000-0000-000000000000'::uuid),"effective_from") WHERE "app"."rates"."deleted_at" is null;
