-- 賽季結束自動發放的戰隊姓名條：記錄來自哪個賽季、第幾名，後台另外列在「賽季姓名條」頁籤
ALTER TABLE "ranking_bars" ADD COLUMN "season_id" integer REFERENCES "seasons"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "ranking_bars" ADD COLUMN "team_rank" integer;
