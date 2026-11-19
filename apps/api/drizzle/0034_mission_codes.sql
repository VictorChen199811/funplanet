CREATE TABLE IF NOT EXISTS "mission_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"mission_id" integer NOT NULL,
	"created_by_staff_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_by_user_id" integer,
	"claimed_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	CONSTRAINT "mission_codes_claim_check" CHECK (("claimed_by_user_id" IS NULL) = ("claimed_at" IS NULL)),
	CONSTRAINT "mission_codes_once_check" CHECK ("claimed_at" IS NULL OR "voided_at" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "mission_codes" ADD CONSTRAINT "mission_codes_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "mission_codes" ADD CONSTRAINT "mission_codes_created_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "mission_codes" ADD CONSTRAINT "mission_codes_claimed_by_user_id_users_id_fk" FOREIGN KEY ("claimed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mission_codes_mission_idx" ON "mission_codes" USING btree ("mission_id","id");
