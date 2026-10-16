CREATE TABLE "app"."project_totals" (
	"organisation_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"consumed_amount" numeric(18, 4) NOT NULL,
	"consumed_hours" numeric(12, 2) NOT NULL,
	"unvalued_hours" numeric(12, 2) NOT NULL,
	"calculated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_totals_organisation_id_project_id_pk" PRIMARY KEY("organisation_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "app"."project_totals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."time_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organisation_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"hours" numeric(5, 2) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"rate_id" uuid,
	"valued_amount" numeric(18, 4),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "time_entries_import_key_unique" UNIQUE("organisation_id","source","external_id"),
	CONSTRAINT "time_entries_hours_check" CHECK ("app"."time_entries"."hours" > 0 and "app"."time_entries"."hours" <= 24),
	CONSTRAINT "time_entries_valuation_check" CHECK (("app"."time_entries"."rate_id" is null) = ("app"."time_entries"."valued_amount" is null))
);
--> statement-breakpoint
ALTER TABLE "app"."time_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Moved by hand: the composite key time_entries_rate_fk references this constraint, so it comes first.
ALTER TABLE "app"."rates" ADD CONSTRAINT "rates_organisation_id_id_unique" UNIQUE("organisation_id","id");--> statement-breakpoint
ALTER TABLE "app"."project_totals" ADD CONSTRAINT "project_totals_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."project_totals" ADD CONSTRAINT "project_totals_project_fk" FOREIGN KEY ("organisation_id","project_id") REFERENCES "app"."projects"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."time_entries" ADD CONSTRAINT "time_entries_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."time_entries" ADD CONSTRAINT "time_entries_project_fk" FOREIGN KEY ("organisation_id","project_id") REFERENCES "app"."projects"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."time_entries" ADD CONSTRAINT "time_entries_person_fk" FOREIGN KEY ("organisation_id","person_id") REFERENCES "app"."people"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."time_entries" ADD CONSTRAINT "time_entries_rate_fk" FOREIGN KEY ("organisation_id","rate_id") REFERENCES "app"."rates"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "time_entries_project_work_date_idx" ON "app"."time_entries" USING btree ("organisation_id","project_id","work_date");--> statement-breakpoint
CREATE INDEX "time_entries_person_idx" ON "app"."time_entries" USING btree ("organisation_id","person_id");--> statement-breakpoint
CREATE POLICY "project_totals_tenant" ON "app"."project_totals" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."project_totals"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."project_totals"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "time_entries_tenant" ON "app"."time_entries" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."time_entries"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."time_entries"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written (ADR-005).
ALTER TABLE "app"."time_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."project_totals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- No DELETE on entries: an import never deletes them (IMP-03).
GRANT SELECT, INSERT, UPDATE ON "app"."time_entries", "app"."project_totals" TO "app_runtime";
