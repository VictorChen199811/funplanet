-- 賽事抽獎：後台每抽一次存一列，前台賽事頁據此播放抽獎動畫
CREATE TABLE "event_draws" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
	"winners" jsonb NOT NULL,
	"pool" jsonb NOT NULL,
	"staff_id" integer REFERENCES "staff_accounts"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX "event_draws_event_idx" ON "event_draws" ("event_id", "id");
