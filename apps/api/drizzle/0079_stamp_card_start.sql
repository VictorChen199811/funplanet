-- 簽到表設定，整站只有一列：starts_on 是開始計算簽到的日期（台北時間），之前的消費不算簽到、也不能領獎；null 代表不限
CREATE TABLE "stamp_card_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"starts_on" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stamp_card_settings_single" CHECK ("id" = 1)
);
