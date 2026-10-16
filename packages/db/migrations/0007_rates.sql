CREATE TABLE "app"."rates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organisation_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"project_id" uuid,
	"rate" numeric(10, 2) NOT NULL,
	"effective_from" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rates_scope_effective_from_unique" UNIQUE NULLS NOT DISTINCT("organisation_id","person_id","project_id","effective_from"),
	CONSTRAINT "rates_rate_check" CHECK ("app"."rates"."rate" > 0)
);
--> statement-breakpoint
ALTER TABLE "app"."rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."rates" ADD CONSTRAINT "rates_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."rates" ADD CONSTRAINT "rates_person_fk" FOREIGN KEY ("organisation_id","person_id") REFERENCES "app"."people"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."rates" ADD CONSTRAINT "rates_project_fk" FOREIGN KEY ("organisation_id","project_id") REFERENCES "app"."projects"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rates_organisation_id_project_id_idx" ON "app"."rates" USING btree ("organisation_id","project_id");--> statement-breakpoint
CREATE POLICY "rates_tenant" ON "app"."rates" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."rates"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."rates"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written (ADR-005).
ALTER TABLE "app"."rates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- DELETE as well: a rate can be removed (RATE-03), and the audit log keeps the record of it.
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."rates" TO "app_runtime";
