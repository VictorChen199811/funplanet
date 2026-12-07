-- 管理員開關的功能（簽到表、商城組合包），預設關閉
CREATE TABLE IF NOT EXISTS "feature_flags" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"stamp_card" boolean DEFAULT false NOT NULL,
	"shop_bundles" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_flags_single" CHECK ("feature_flags"."id" = 1)
);
--> statement-breakpoint
INSERT INTO "feature_flags" ("id") VALUES (1) ON CONFLICT DO NOTHING;
