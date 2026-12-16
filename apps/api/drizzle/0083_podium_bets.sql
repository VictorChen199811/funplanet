-- 猜前三名：報到開始後押會員進前三名，裁判接手第一場後截止
CREATE TABLE IF NOT EXISTS "podium_bets" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL REFERENCES "events"("id"),
	"user_id" integer NOT NULL REFERENCES "users"("id"),
	"pick_user_id" integer NOT NULL REFERENCES "users"("id"),
	"amount" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"payout" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "podium_bets_amount_positive" CHECK ("podium_bets"."amount" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "podium_bets_open_idx" ON "podium_bets" ("event_id","user_id","pick_user_id") WHERE "podium_bets"."status" = 'open';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "podium_bets_user_idx" ON "podium_bets" ("user_id","created_at");
--> statement-breakpoint
-- 撤回賽程後選手取消再重新報名會刪掉舊報名，下注紀錄不能擋住
ALTER TABLE "match_bets" DROP CONSTRAINT IF EXISTS "match_bets_player1_entry_id_fkey";
--> statement-breakpoint
ALTER TABLE "match_bets" DROP CONSTRAINT IF EXISTS "match_bets_player2_entry_id_fkey";
--> statement-breakpoint
ALTER TABLE "match_bets" DROP CONSTRAINT IF EXISTS "match_bets_entry_id_fkey";
