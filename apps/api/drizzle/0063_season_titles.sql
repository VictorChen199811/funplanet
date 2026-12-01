-- 賽季紀念稱號：稱號用的簡稱（沒填就用賽季名稱），以及季末前三名稱號的發放時間
ALTER TABLE "seasons" ADD COLUMN "title_short_name" text;
--> statement-breakpoint
-- 已結束的賽季也要補發：名次可以從成績重新算出來，所以不預先標記為已發放
ALTER TABLE "seasons" ADD COLUMN "rank_titles_awarded_at" timestamp with time zone;
