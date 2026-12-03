-- 從會員設為工作人員的帳號沒有密碼，只能用 Google 登入；管理員重設密碼後才可以用密碼登入
ALTER TABLE "staff_accounts" ADD COLUMN "password_set" boolean DEFAULT true NOT NULL;
