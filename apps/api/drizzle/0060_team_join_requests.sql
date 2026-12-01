-- 選手申請加入戰隊，隊長核准或拒絕；每位選手同時只能有一筆申請，處理完就刪除
CREATE TABLE "team_join_requests" (
  "id" serial PRIMARY KEY NOT NULL,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE CASCADE,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "team_join_requests_user_idx" ON "team_join_requests" ("user_id");
--> statement-breakpoint
CREATE INDEX "team_join_requests_team_idx" ON "team_join_requests" ("team_id");
--> statement-breakpoint
-- 選手可以自己退出、再申請加入別隊，不再需要「選過就鎖定」
ALTER TABLE "users" DROP COLUMN "team_chosen_at";
