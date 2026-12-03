-- 工作人員帳號綁定 Google：綁定後可以用 Google 登入後台；同一個 Google 帳號只能綁一個工作人員帳號
ALTER TABLE "staff_accounts" ADD COLUMN "google_sub" text;
--> statement-breakpoint
ALTER TABLE "staff_accounts" ADD COLUMN "google_email" text;
--> statement-breakpoint
ALTER TABLE "staff_accounts" ADD CONSTRAINT "staff_accounts_google_sub_unique" UNIQUE("google_sub");
