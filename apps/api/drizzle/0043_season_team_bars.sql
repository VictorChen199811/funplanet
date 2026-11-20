-- 賽季結束後自動把戰隊前三名姓名條發給隊員；記錄發放時間避免重複
ALTER TABLE "seasons" ADD COLUMN "team_bars_awarded_at" timestamp with time zone;
--> statement-breakpoint
-- 功能上線前已結束的賽季不補發：當時的姓名條圖片與隊員名單已無從得知
UPDATE "seasons" SET "team_bars_awarded_at" = now() WHERE "ends_at" < now();
