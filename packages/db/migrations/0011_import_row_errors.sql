CREATE TYPE "app"."import_row_error_code" AS ENUM('MISSING_EXTERNAL_ID', 'DUPLICATE_IN_FILE', 'INVALID_DATE', 'INVALID_HOURS', 'UNKNOWN_PROJECT', 'ARCHIVED_PROJECT', 'UNKNOWN_PERSON', 'DESCRIPTION_TOO_LONG');--> statement-breakpoint
CREATE TABLE "app"."import_row_errors" (
	"organisation_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"code" "app"."import_row_error_code" NOT NULL,
	"message" text NOT NULL,
	"external_id" text DEFAULT '' NOT NULL,
	CONSTRAINT "import_row_errors_import_id_row_number_pk" PRIMARY KEY("import_id","row_number")
);
--> statement-breakpoint
ALTER TABLE "app"."import_row_errors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."import_row_errors" ADD CONSTRAINT "import_row_errors_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."import_row_errors" ADD CONSTRAINT "import_row_errors_import_fk" FOREIGN KEY ("organisation_id","import_id") REFERENCES "app"."imports"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "import_row_errors_tenant" ON "app"."import_row_errors" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."import_row_errors"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."import_row_errors"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written (ADR-005).
ALTER TABLE "app"."import_row_errors" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Written once, with the import; never changed.
GRANT SELECT, INSERT ON "app"."import_row_errors" TO "app_runtime";
