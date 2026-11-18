ALTER TABLE "seasons" ADD COLUMN "ranking_banners" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
-- 原本個人與戰隊共用的一張排名圖，改成戰鬥陀螺的個人與戰隊排名圖
UPDATE "seasons" SET "ranking_banners" = jsonb_build_object('players:beyblade', "ranking_path", 'teams:beyblade', "ranking_path") WHERE "ranking_path" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "seasons" DROP COLUMN "ranking_path";
