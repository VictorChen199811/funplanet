-- 家長帳號：小孩是完整的選手但沒有自己的登入，家長登入後切換身分代為操作
CREATE TABLE "guardianships" (
	"id" serial PRIMARY KEY NOT NULL,
	"guardian_user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"child_user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"role" text DEFAULT 'owner' NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guardianships_not_self" CHECK ("guardian_user_id" <> "child_user_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "guardianships_pair_idx" ON "guardianships" USING btree ("guardian_user_id","child_user_id");
--> statement-breakpoint
CREATE INDEX "guardianships_child_idx" ON "guardianships" USING btree ("child_user_id");
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "acting_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL;
