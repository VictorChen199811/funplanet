-- 館主挑戰的顯示順序：後台可以調整，選手端列表照這個順序；既有挑戰先照建立順序排
ALTER TABLE "challenges" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE "challenges" SET "sort_order" = "id";
