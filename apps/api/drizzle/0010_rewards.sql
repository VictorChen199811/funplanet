ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "point_balance" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_point_balance_check" CHECK ("point_balance" >= 0);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "missions" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"points" integer NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"qr_secret" text NOT NULL,
	"created_by_staff_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "missions_points_check" CHECK ("points" > 0)
);
--> statement-breakpoint
ALTER TABLE "missions" ADD CONSTRAINT "missions_created_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"image_path" text,
	"cost" integer NOT NULL,
	"stock" integer,
	"per_user_limit" integer,
	"active" boolean DEFAULT false NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_cost_check" CHECK ("cost" > 0),
	CONSTRAINT "products_stock_check" CHECK ("stock" IS NULL OR "stock" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "redemptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"product_name" text NOT NULL,
	"cost" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"fulfilled_at" timestamp with time zone,
	"fulfilled_by_staff_id" integer,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_staff_id" integer,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_fulfilled_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("fulfilled_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_cancelled_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("cancelled_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "redemptions_user_idx" ON "redemptions" USING btree ("user_id","created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "redemptions_status_idx" ON "redemptions" USING btree ("status","created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "point_ledger" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"delta" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"source" text NOT NULL,
	"mission_id" integer,
	"event_id" integer,
	"redemption_id" integer,
	"staff_id" integer,
	"reason" text DEFAULT '' NOT NULL,
	"ref_key" text NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "point_ledger_ref_key_unique" UNIQUE("ref_key"),
	CONSTRAINT "point_ledger_delta_check" CHECK ("delta" <> 0),
	CONSTRAINT "point_ledger_balance_check" CHECK ("balance_after" >= 0)
);
--> statement-breakpoint
ALTER TABLE "point_ledger" ADD CONSTRAINT "point_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "point_ledger" ADD CONSTRAINT "point_ledger_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "point_ledger" ADD CONSTRAINT "point_ledger_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "point_ledger" ADD CONSTRAINT "point_ledger_redemption_id_redemptions_id_fk" FOREIGN KEY ("redemption_id") REFERENCES "public"."redemptions"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "point_ledger" ADD CONSTRAINT "point_ledger_staff_id_staff_accounts_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "point_ledger_user_idx" ON "point_ledger" USING btree ("user_id","id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "point_ledger_mission_idx" ON "point_ledger" USING btree ("mission_id","user_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "point_ledger_created_idx" ON "point_ledger" USING btree ("created_at");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION point_ledger_append_only() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'point_ledger 只能新增，不能修改或刪除';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "point_ledger_no_update" BEFORE UPDATE OR DELETE ON "point_ledger" FOR EACH ROW EXECUTE FUNCTION point_ledger_append_only();
