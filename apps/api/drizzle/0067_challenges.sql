-- 館主挑戰：選手到櫃台挑戰館主或魔王，工作人員登記勝負；勝場從 challenge_attempts 即時計算，達到里程碑時自動發獎
CREATE TABLE "challenges" (
	"id" serial PRIMARY KEY NOT NULL,
	"role" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"image_path" text,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"show_on_player" boolean DEFAULT true NOT NULL,
	"created_by_staff_id" integer NOT NULL REFERENCES "staff_accounts"("id"),
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "challenges_role" CHECK ("role" in ('gym', 'boss'))
);
--> statement-breakpoint
-- 里程碑：同一個挑戰裡啟用中的門檻不能重複；已經有人領過的只能停用，不能改門檻和獎勵
CREATE TABLE "challenge_milestones" (
	"id" serial PRIMARY KEY NOT NULL,
	"challenge_id" integer NOT NULL REFERENCES "challenges"("id"),
	"wins" integer NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"decoration_kind" text,
	"decoration_id" text,
	"decoration_name" text,
	"product_id" integer REFERENCES "products"("id"),
	"disabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "challenge_milestones_wins" CHECK ("wins" >= 1),
	CONSTRAINT "challenge_milestones_points" CHECK ("points" >= 0),
	CONSTRAINT "challenge_milestones_something" CHECK ("points" > 0 OR "decoration_id" IS NOT NULL OR "product_id" IS NOT NULL),
	CONSTRAINT "challenge_milestones_decoration_kind" CHECK ("decoration_kind" IS NULL OR "decoration_kind" in ('avatarFrame', 'customTitle', 'rankingBar'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "challenge_milestones_wins_idx" ON "challenge_milestones" ("challenge_id", "wins") WHERE NOT "disabled";
--> statement-breakpoint
-- 每一次挑戰；刪除只做標記，已發的獎勵不收回
CREATE TABLE "challenge_attempts" (
	"id" serial PRIMARY KEY NOT NULL,
	"challenge_id" integer NOT NULL REFERENCES "challenges"("id"),
	"user_id" integer NOT NULL REFERENCES "users"("id"),
	"won" boolean NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by_staff_id" integer NOT NULL REFERENCES "staff_accounts"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by_staff_id" integer REFERENCES "staff_accounts"("id")
);
--> statement-breakpoint
CREATE INDEX "challenge_attempts_challenge_user_idx" ON "challenge_attempts" ("challenge_id", "user_id");
--> statement-breakpoint
CREATE INDEX "challenge_attempts_user_idx" ON "challenge_attempts" ("user_id");
--> statement-breakpoint
-- 已發出的里程碑獎勵：每人每個里程碑只發一次
CREATE TABLE "challenge_rewards" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL REFERENCES "users"("id"),
	"challenge_id" integer NOT NULL REFERENCES "challenges"("id"),
	"milestone_id" integer NOT NULL REFERENCES "challenge_milestones"("id"),
	"attempt_id" integer REFERENCES "challenge_attempts"("id"),
	"points" integer DEFAULT 0 NOT NULL,
	"decoration_granted" boolean DEFAULT false NOT NULL,
	"redemption_id" integer REFERENCES "redemptions"("id"),
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "challenge_rewards_user_milestone_idx" ON "challenge_rewards" ("user_id", "milestone_id");
--> statement-breakpoint
CREATE INDEX "challenge_rewards_milestone_idx" ON "challenge_rewards" ("milestone_id");
