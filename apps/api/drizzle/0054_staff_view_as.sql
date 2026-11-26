-- 站長以其他工作人員帳號的身分唯讀檢視後台；staff_id 是站長本人，view_staff_id 是被檢視的帳號
ALTER TABLE "sessions" ADD COLUMN "view_staff_id" integer REFERENCES "staff_accounts"("id") ON DELETE CASCADE;
