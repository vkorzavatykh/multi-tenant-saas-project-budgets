CREATE TABLE "app"."alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"threshold" smallint NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" uuid,
	CONSTRAINT "alerts_threshold_check" CHECK ("app"."alerts"."threshold" in (75, 90, 100)),
	CONSTRAINT "alerts_acknowledged_check" CHECK (("app"."alerts"."acknowledged_at" is null) = ("app"."alerts"."acknowledged_by" is null))
);
--> statement-breakpoint
ALTER TABLE "app"."alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."alerts" ADD CONSTRAINT "alerts_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."alerts" ADD CONSTRAINT "alerts_acknowledged_by_users_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "auth"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."alerts" ADD CONSTRAINT "alerts_project_fk" FOREIGN KEY ("organisation_id","project_id") REFERENCES "app"."projects"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_open_unique" ON "app"."alerts" USING btree ("organisation_id","project_id","threshold") WHERE "app"."alerts"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "alerts_organisation_raised_idx" ON "app"."alerts" USING btree ("organisation_id","raised_at");--> statement-breakpoint
CREATE POLICY "alerts_tenant" ON "app"."alerts" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."alerts"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."alerts"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written (ADR-005).
ALTER TABLE "app"."alerts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- No DELETE: a resolved alert is history.
GRANT SELECT, INSERT, UPDATE ON "app"."alerts" TO "app_runtime";
