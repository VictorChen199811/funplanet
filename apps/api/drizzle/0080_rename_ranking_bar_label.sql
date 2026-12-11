-- 「姓名條」改稱「背景版」：預設名稱、商城預設分類，以及名稱裡帶「姓名條」的既有背景版（含賽季自動發放的戰隊背景版）
ALTER TABLE "ranking_bars" ALTER COLUMN "name" SET DEFAULT '背景版';
--> statement-breakpoint
UPDATE "ranking_bars" SET "name" = replace("name", '姓名條', '背景版') WHERE "name" LIKE '%姓名條%';
--> statement-breakpoint
UPDATE "product_categories" SET "name" = '背景版', "updated_at" = now()
WHERE "name" = '姓名條' AND NOT EXISTS (SELECT 1 FROM "product_categories" WHERE lower("name") = '背景版');
