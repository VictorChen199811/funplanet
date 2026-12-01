-- 戰隊招募設定：是否開放申請、招募標語、人數上限（空值表示不限）
ALTER TABLE "teams" ADD COLUMN "recruiting" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "recruit_message" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "member_limit" integer CHECK ("member_limit" > 0);
--> statement-breakpoint
-- 戰隊公告：隊長或副隊長發布，只有隊員看得到
CREATE TABLE "team_announcements" (
  "id" serial PRIMARY KEY NOT NULL,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE CASCADE,
  "author_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "body" text NOT NULL,
  "pinned" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "team_announcements_team_idx" ON "team_announcements" ("team_id", "created_at" DESC);
