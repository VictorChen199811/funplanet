-- 商品分類：後台可以新增、編輯、停用或刪除；上架到點數商城的商品必須有分類
CREATE TABLE IF NOT EXISTS "product_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_categories_name_idx" ON "product_categories" (lower("name"));
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "category_id" integer REFERENCES "product_categories"("id") ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "products_category_idx" ON "products" ("category_id");
--> statement-breakpoint
-- 原本商城寫死的分類（實體商品／頭像框／稱號／姓名條）改成資料庫裡的預設分類
INSERT INTO "product_categories" ("name", "sort") VALUES ('實體商品', 10), ('頭像框', 20), ('稱號', 30), ('姓名條', 40)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- 現有商品依原本的類型歸到對應分類，已上架的商品維持上架；只供發券的商品不會上架，同樣歸到實體商品
UPDATE "products" SET "category_id" = (
	SELECT "id" FROM "product_categories" WHERE lower("name") = lower(CASE
		WHEN "products"."avatar_frame_id" IS NOT NULL THEN '頭像框'
		WHEN "products"."custom_title_id" IS NOT NULL THEN '稱號'
		WHEN "products"."ranking_bar_id" IS NOT NULL THEN '姓名條'
		ELSE '實體商品'
	END)
) WHERE "category_id" IS NULL;
--> statement-breakpoint
-- 沒有分類的商品只能維持未上架（萬一有對不到分類的舊資料，先下架）
UPDATE "products" SET "active" = false WHERE "active" AND "category_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_listed_needs_category" CHECK (NOT "active" OR "category_id" IS NOT NULL);
