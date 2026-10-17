CREATE TYPE "app"."import_status" AS ENUM('queued', 'running', 'done', 'failed');--> statement-breakpoint
CREATE TABLE "app"."imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organisation_id" uuid NOT NULL,
	"source" text NOT NULL,
	"file_name" text NOT NULL,
	"file_size" integer NOT NULL,
	"row_count" integer NOT NULL,
	"status" "app"."import_status" DEFAULT 'queued' NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"rows_created" integer,
	"rows_updated" integer,
	"rows_unchanged" integer,
	"rows_rejected" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "imports_organisation_id_id_unique" UNIQUE("organisation_id","id"),
	CONSTRAINT "imports_source_check" CHECK ("app"."imports"."source" ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
	CONSTRAINT "imports_file_size_check" CHECK ("app"."imports"."file_size" between 1 and 10485760),
	CONSTRAINT "imports_row_count_check" CHECK ("app"."imports"."row_count" between 0 and 100000)
);
--> statement-breakpoint
ALTER TABLE "app"."imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."imports" ADD CONSTRAINT "imports_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."imports" ADD CONSTRAINT "imports_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "auth"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "imports_organisation_created_idx" ON "app"."imports" USING btree ("organisation_id","created_at");--> statement-breakpoint
CREATE POLICY "imports_tenant" ON "app"."imports" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."imports"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."imports"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written (ADR-005).
ALTER TABLE "app"."imports" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- No DELETE: imports are history.
GRANT SELECT, INSERT, UPDATE ON "app"."imports" TO "app_runtime";
