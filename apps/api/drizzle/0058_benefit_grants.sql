-- 福利：一次發點數或裝飾給一群會員；點數入帳寫在 point_ledger，裝飾寫進各自的持有表
CREATE TABLE "benefit_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"decoration_kind" text,
	"decoration_id" text,
	"decoration_name" text,
	"reason" text NOT NULL,
	"filter" jsonb NOT NULL,
	"from_at" timestamp with time zone,
	"to_at" timestamp with time zone,
	"recipients" integer DEFAULT 0 NOT NULL,
	"decoration_recipients" integer DEFAULT 0 NOT NULL,
	"created_by_staff_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "benefit_grants_points" CHECK ("points" >= 0),
	CONSTRAINT "benefit_grants_something" CHECK ("points" > 0 OR "decoration_id" IS NOT NULL),
	CONSTRAINT "benefit_grants_decoration_kind" CHECK ("decoration_kind" IS NULL OR "decoration_kind" in ('avatarFrame', 'customTitle', 'rankingBar'))
);
--> statement-breakpoint
ALTER TABLE "benefit_grants" ADD CONSTRAINT "benefit_grants_created_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
