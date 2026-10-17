CREATE TABLE "app"."stripe_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
-- Hand-written (ADR-005). No DELETE: the IDs keep a replayed event from being applied again (BIL-03).
GRANT SELECT, INSERT, UPDATE ON "app"."stripe_events" TO "app_runtime";
