-- A user's own memberships and organisations are visible only before a tenant is chosen. Inside a
-- tenant, an unfiltered query returns that tenant's rows alone, even for a user who belongs to other
-- organisations too (TEN-02, docs/security.md §4).
ALTER POLICY "memberships_own" ON "app"."memberships" TO app_runtime USING (nullif(current_setting('app.organisation_id', true), '')::uuid is null and "app"."memberships"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
ALTER POLICY "organisations_member" ON "app"."organisations" TO app_runtime USING (nullif(current_setting('app.organisation_id', true), '')::uuid is null and exists (
        select 1 from app.memberships m
        where m.organisation_id = "app"."organisations"."id" and m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      ));
