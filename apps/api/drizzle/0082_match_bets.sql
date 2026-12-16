-- 單場下注：會員用商城點數猜勝方，獎池制浮動賠率。總開關預設關閉，每場賽事再個別開放
ALTER TABLE "feature_flags" ADD COLUMN IF NOT EXISTS "betting" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN IF NOT EXISTS "bet_match_limit" integer DEFAULT 50 NOT NULL;
--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN IF NOT EXISTS "bet_daily_limit" integer DEFAULT 200 NOT NULL;
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "betting_enabled" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "betting_closed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "adult_confirmed_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "match_bets" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL REFERENCES "events"("id"),
	"match_id" integer REFERENCES "matches"("id") ON DELETE SET NULL,
	"user_id" integer NOT NULL REFERENCES "users"("id"),
	"player1_entry_id" integer NOT NULL REFERENCES "entries"("id"),
	"player2_entry_id" integer NOT NULL REFERENCES "entries"("id"),
	"entry_id" integer NOT NULL REFERENCES "entries"("id"),
	"amount" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"payout" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "match_bets_amount_positive" CHECK ("match_bets"."amount" > 0),
	CONSTRAINT "match_bets_pick_in_match" CHECK ("match_bets"."entry_id" in ("match_bets"."player1_entry_id", "match_bets"."player2_entry_id"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "match_bets_open_idx" ON "match_bets" ("match_id","user_id") WHERE "match_bets"."status" = 'open';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "match_bets_event_idx" ON "match_bets" ("event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "match_bets_user_idx" ON "match_bets" ("user_id","created_at");
