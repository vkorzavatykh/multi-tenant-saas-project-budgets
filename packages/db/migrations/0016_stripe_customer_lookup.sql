ALTER TABLE "app"."subscriptions" ADD COLUMN "cancel_at" timestamp with time zone;--> statement-breakpoint
CREATE POLICY "subscriptions_customer_lookup" ON "app"."subscriptions" AS PERMISSIVE FOR SELECT TO "app_owner" USING (true);--> statement-breakpoint
-- Hand-written (ADR-005, ADR-007): the only code that reads across tenants. It maps a Stripe customer to
-- its organisation and returns that one value; the worker continues under that organisation's context.
-- It runs as its owner, app_owner, through the policy above; search_path is fixed so that nothing a
-- caller puts on it can stand in for the table or the functions it uses.
CREATE FUNCTION "app"."organisation_for_stripe_customer"(customer_id text) RETURNS uuid
    LANGUAGE sql STABLE STRICT SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
AS $$
    SELECT organisation_id FROM app.subscriptions WHERE stripe_customer_id = customer_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."organisation_for_stripe_customer"(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."organisation_for_stripe_customer"(text) TO "app_runtime";
