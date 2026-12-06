-- 點數商城組合包：商品可以包含其他商品，兌換時一次扣各品項庫存並發放裝飾
ALTER TABLE "products" ADD COLUMN "bundle_items" jsonb;
--> statement-breakpoint
ALTER TABLE "redemptions" ADD COLUMN "bundle_items" jsonb;
