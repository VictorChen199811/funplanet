-- 館主挑戰里程碑可以附帶成就稱號：達標時寫入 user_titles，稱號 id 為 challenge-<里程碑 id>
ALTER TABLE "challenge_milestones" ADD COLUMN "title_name" text;
--> statement-breakpoint
ALTER TABLE "challenge_milestones" DROP CONSTRAINT "challenge_milestones_something";
--> statement-breakpoint
ALTER TABLE "challenge_milestones" ADD CONSTRAINT "challenge_milestones_something" CHECK ("challenge_milestones"."points" > 0 OR "challenge_milestones"."decoration_id" IS NOT NULL OR "challenge_milestones"."product_id" IS NOT NULL OR "challenge_milestones"."title_name" IS NOT NULL);
