-- 兌換券：後台可以直接發送兌換券給選手，不用扣點，也不限商城上架的商品
ALTER TABLE "redemptions" ALTER COLUMN "product_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "redemptions" ADD COLUMN "issued_by_staff_id" integer REFERENCES "staff_accounts"("id");
--> statement-breakpoint
ALTER TABLE "redemptions" ADD COLUMN "issue_note" text;
