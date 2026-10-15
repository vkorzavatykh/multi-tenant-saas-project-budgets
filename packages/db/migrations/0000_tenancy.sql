CREATE SCHEMA "app";
--> statement-breakpoint
CREATE SCHEMA "auth";
--> statement-breakpoint
CREATE SCHEMA "pgboss";
--> statement-breakpoint
CREATE TYPE "app"."membership_role" AS ENUM('owner', 'admin', 'member');--> statement-breakpoint
CREATE TABLE "app"."memberships" (
	"organisation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "app"."membership_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_organisation_id_user_id_pk" PRIMARY KEY("organisation_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "app"."memberships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."organisations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"currency" char(3) NOT NULL,
	"time_zone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisations_slug_unique" UNIQUE("slug"),
	CONSTRAINT "organisations_currency_check" CHECK ("app"."organisations"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "app"."organisations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."memberships" ADD CONSTRAINT "memberships_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memberships_user_id_idx" ON "app"."memberships" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "memberships_tenant" ON "app"."memberships" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."memberships"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."memberships"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "memberships_own" ON "app"."memberships" AS PERMISSIVE FOR SELECT TO "app_runtime" USING ("app"."memberships"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organisations_tenant" ON "app"."organisations" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."organisations"."id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."organisations"."id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "organisations_member" ON "app"."organisations" AS PERMISSIVE FOR SELECT TO "app_runtime" USING (exists (
        select 1 from app.memberships m
        where m.organisation_id = "app"."organisations"."id" and m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      ));--> statement-breakpoint
-- Hand-written from here on: what drizzle-kit can't express (ADR-005).
-- FORCE makes RLS apply to the table owner as well, so it holds even if ownership changes (ADR-007).
ALTER TABLE "app"."organisations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- app_runtime owns nothing; it is granted data access schema by schema and table by table.
GRANT USAGE ON SCHEMA "app", "auth", "pgboss" TO "app_runtime";--> statement-breakpoint
-- No DELETE: nothing in the product deletes an organisation.
GRANT SELECT, INSERT, UPDATE ON "app"."organisations" TO "app_runtime";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "app"."memberships" TO "app_runtime";
