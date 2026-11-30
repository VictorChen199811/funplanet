-- 裁判預設不能幫選手報到，由管理員逐一開放；工作人員與管理員不看這個欄位
ALTER TABLE "staff_accounts" ADD COLUMN "can_check_in" boolean DEFAULT false NOT NULL;
