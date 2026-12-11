-- 店內投屏：電視用後台產生的網址開啟，不需登入；網址裡的密鑰只存雜湊。先關著，到功能開關打開
ALTER TABLE "feature_flags" ADD COLUMN IF NOT EXISTS "display" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "display_screens" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"pinned_event_id" integer REFERENCES "events"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "display_screens_token_idx" ON "display_screens" ("token_hash");
