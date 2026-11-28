-- 名人堂戰隊隊員：標記隊長與貢獻度前三名，前台有特殊顯示
ALTER TABLE "hall_of_fame_people" ADD COLUMN "captain" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "hall_of_fame_people" ADD COLUMN "contribution_rank" integer;
--> statement-breakpoint
ALTER TABLE "hall_of_fame_people" ADD CONSTRAINT "hall_of_fame_people_contribution_rank" CHECK ("contribution_rank" between 1 and 3);
