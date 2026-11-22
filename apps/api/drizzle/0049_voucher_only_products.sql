-- 只供發券的商品：不會出現在點數商城，只用來發送兌換券並管理庫存
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "voucher_only" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- 只供發券的商品不用點數，點數必須大於 0 的限制只套用在商城商品
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_cost_check";
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_cost_check" CHECK ("voucher_only" OR "cost" > 0);
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_voucher_only_hidden" CHECK (NOT ("voucher_only" AND "active"));
