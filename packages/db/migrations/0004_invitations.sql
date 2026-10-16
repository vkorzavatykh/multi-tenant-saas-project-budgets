CREATE TABLE "app"."invitations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organisation_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" "app"."membership_role" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"invited_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitations_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "app"."invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD CONSTRAINT "invitations_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "app"."organisations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD CONSTRAINT "invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "auth"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitations_open_email_idx" ON "app"."invitations" USING btree ("organisation_id",lower("email")) WHERE "app"."invitations"."accepted_at" is null and "app"."invitations"."revoked_at" is null;--> statement-breakpoint
CREATE POLICY "invitations_tenant" ON "app"."invitations" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."invitations"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid) WITH CHECK ("app"."invitations"."organisation_id" = nullif(current_setting('app.organisation_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "invitations_invitee" ON "app"."invitations" AS PERMISSIVE FOR SELECT TO "app_runtime" USING (nullif(current_setting('app.organisation_id', true), '')::uuid is null and lower("app"."invitations"."email") = lower(nullif(current_setting('app.user_email', true), '')));--> statement-breakpoint
-- Hand-written (ADR-005).
ALTER TABLE "app"."invitations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- No DELETE: revoking sets revoked_at, so the history stays.
GRANT SELECT, INSERT, UPDATE ON "app"."invitations" TO "app_runtime";
