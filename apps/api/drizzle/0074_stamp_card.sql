-- 簽到表：當天有消費紀錄（賽事報到、一番賞、夾娃娃機、館主挑戰）就算簽到，從既有紀錄即時算出，不另外存表
-- 獎勵門檻：當月累計簽到天數達標就能領；啟用中的門檻天數不能重複
CREATE TABLE "stamp_tiers" (
	"id" serial PRIMARY KEY NOT NULL,
	"days" integer NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"decoration_kind" text,
	"decoration_id" text,
	"decoration_name" text,
	"product_id" integer REFERENCES "products"("id"),
	"disabled" boolean DEFAULT false NOT NULL,
	"created_by_staff_id" integer NOT NULL REFERENCES "staff_accounts"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stamp_tiers_days" CHECK ("days" between 1 and 31),
	CONSTRAINT "stamp_tiers_points" CHECK ("points" >= 0),
	CONSTRAINT "stamp_tiers_something" CHECK ("points" > 0 OR "decoration_id" IS NOT NULL OR "product_id" IS NOT NULL),
	CONSTRAINT "stamp_tiers_decoration_kind" CHECK ("decoration_kind" IS NULL OR "decoration_kind" in ('avatarFrame', 'customTitle', 'rankingBar'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "stamp_tiers_days_idx" ON "stamp_tiers" ("days") WHERE NOT "disabled";
--> statement-breakpoint
-- 已領取的簽到獎勵：每人每月每個門檻只領一次
CREATE TABLE "stamp_claims" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL REFERENCES "users"("id"),
	"month" text NOT NULL,
	"tier_id" integer NOT NULL REFERENCES "stamp_tiers"("id"),
	"days" integer NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"decoration_granted" boolean DEFAULT false NOT NULL,
	"redemption_id" integer REFERENCES "redemptions"("id"),
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "stamp_claims_user_month_tier_idx" ON "stamp_claims" ("user_id", "month", "tier_id");
--> statement-breakpoint
CREATE INDEX "stamp_claims_tier_idx" ON "stamp_claims" ("tier_id", "month");
