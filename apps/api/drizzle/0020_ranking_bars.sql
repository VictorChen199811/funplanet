ALTER TABLE "users" ADD COLUMN "equipped_ranking_bar_id" text;
--> statement-breakpoint
CREATE TABLE "ranking_bars" (
  "id" text PRIMARY KEY,
  "enabled" boolean DEFAULT true NOT NULL,
  "static_path" text NOT NULL,
  "animated_path" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_ranking_bars" (
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "bar_id" text NOT NULL REFERENCES "ranking_bars"("id") ON DELETE CASCADE,
  "granted_by" integer REFERENCES "staff_accounts"("id") ON DELETE SET NULL,
  "granted_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "bar_id")
);
--> statement-breakpoint
CREATE INDEX "user_ranking_bars_bar_idx" ON "user_ranking_bars" ("bar_id");
