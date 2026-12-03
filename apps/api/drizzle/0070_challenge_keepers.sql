-- 館主帳號：管理員指定哪些工作人員帳號負責哪個挑戰；被指定的裁判也可以登記這個挑戰的勝負
CREATE TABLE "challenge_keepers" (
	"challenge_id" integer NOT NULL REFERENCES "challenges"("id"),
	"staff_id" integer NOT NULL REFERENCES "staff_accounts"("id"),
	"created_by_staff_id" integer NOT NULL REFERENCES "staff_accounts"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "challenge_keepers_pk" PRIMARY KEY("challenge_id","staff_id")
);
--> statement-breakpoint
CREATE INDEX "challenge_keepers_staff_idx" ON "challenge_keepers" ("staff_id");
