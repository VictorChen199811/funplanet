-- 館主挑戰的報名費：挑戰一次收多少錢（元），現場收；0 表示免費
ALTER TABLE "challenges" ADD COLUMN "entry_fee" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "challenges" ADD CONSTRAINT "challenges_entry_fee" CHECK ("challenges"."entry_fee" >= 0);
