CREATE TYPE "app"."project_status" AS ENUM('active', 'archived');--> statement-breakpoint
CREATE TABLE "app"."clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organisation_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_organisation_id_id_unique" UNIQUE("organisation_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."clients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."people" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organisation_id" uuid NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_organisation_id_id_unique" UNIQUE("organisation_id","id"),
	CONSTRAINT "people_organisation_id_email_unique" UNIQUE("organisation_id","email"),
	CONSTRAINT "people_email_check" CHECK ("app"."people"."email" = lower("app"."people"."email"))
);
--> statement-breakpoint
ALTER TABLE "app"."people" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organisation_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"budget_amount" numeric(14, 2) NOT NULL,
	"status" "app"."project_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_organisation_id_id_unique" UNIQUE("organisation_id","id"),
	CONSTRAINT "projects_organisation_id_code_unique" UNIQUE("organisation_id","code"),
	CONSTRAINT "projects_budget_amount_check" CHECK ("app"."projects"."budget_amount" > 0),
	CONSTRAINT "projects_code_check" CHECK ("app"."projects"."code" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$')
);
--> statement-breakpoint
ALTER TABLE "app"."projects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."clients" ADD CONSTRAINT "clients_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."people" ADD CONSTRAINT "people_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."projects" ADD CONSTRAINT "projects_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."projects" ADD CONSTRAINT "projects_client_fk" FOREIGN KEY ("organisation_id","client_id") REFERENCES "app"."clients"("organisation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "projects_organisation_id_client_id_idx" ON "app"."projects" USING btree ("organisation_id","client_id");--> statement-breakpoint
CREATE POLICY "clients_tenant" ON "app"."clients" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."clients"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."clients"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_tenant" ON "app"."people" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."people"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."people"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "projects_tenant" ON "app"."projects" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."projects"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."projects"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written (ADR-005).
ALTER TABLE "app"."clients" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."projects" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."people" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- No DELETE: projects are archived, and clients and people stay referenced by projects and entries.
GRANT SELECT, INSERT, UPDATE ON "app"."clients", "app"."projects", "app"."people" TO "app_runtime";
