ALTER TABLE "users" ADD COLUMN "equipped_title_frame_id" text;
--> statement-breakpoint
-- 原本成就頭像框跟著成就稱號走；分開後沿用目前的外觀
UPDATE "users" SET "equipped_title_frame_id" = "equipped_title_id" WHERE "equipped_title_id" IS NOT NULL;
