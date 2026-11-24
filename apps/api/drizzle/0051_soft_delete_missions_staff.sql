-- 後台可以刪除任務與工作人員帳號；點數紀錄與操作紀錄仍指向原本的資料，所以只標記刪除、不真的移除
ALTER TABLE "missions" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "staff_accounts" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;
