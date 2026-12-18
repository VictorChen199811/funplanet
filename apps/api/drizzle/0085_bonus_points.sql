-- 下注派彩改發「獎勵點數」：可以下注、兌換虛擬裝飾，不能兌換實體商品。舊的派彩維持在商城點數
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "bonus_balance" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_bonus_balance_check" CHECK ("bonus_balance" >= 0);
--> statement-breakpoint
-- 帳本每筆記在哪個錢包；balance_after 是那個錢包異動後的餘額
ALTER TABLE "point_ledger" ADD COLUMN IF NOT EXISTS "wallet" text DEFAULT 'shop' NOT NULL;
--> statement-breakpoint
ALTER TABLE "point_ledger" ADD CONSTRAINT "point_ledger_wallet_check" CHECK ("wallet" in ('shop', 'bonus'));
--> statement-breakpoint
-- 下注本金中由獎勵點數支付的部分，退點時照原本的錢包退回
ALTER TABLE "match_bets" ADD COLUMN IF NOT EXISTS "bonus_amount" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "match_bets" ADD CONSTRAINT "match_bets_bonus_amount_range" CHECK ("bonus_amount" between 0 and "amount");
--> statement-breakpoint
ALTER TABLE "podium_bets" ADD COLUMN IF NOT EXISTS "bonus_amount" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "podium_bets" ADD CONSTRAINT "podium_bets_bonus_amount_range" CHECK ("bonus_amount" between 0 and "amount");
--> statement-breakpoint
-- 兌換虛擬裝飾時由獎勵點數支付的部分
ALTER TABLE "redemptions" ADD COLUMN IF NOT EXISTS "bonus_cost" integer DEFAULT 0 NOT NULL;
