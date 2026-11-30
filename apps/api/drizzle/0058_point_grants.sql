-- 普發點數：一次發給一批人，每人的入帳寫在 point_ledger
CREATE TABLE "point_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"points" integer NOT NULL,
	"reason" text NOT NULL,
	"filter" jsonb NOT NULL,
	"from_at" timestamp with time zone,
	"to_at" timestamp with time zone,
	"recipients" integer DEFAULT 0 NOT NULL,
	"created_by_staff_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "point_grants_points_positive" CHECK ("points" > 0)
);
--> statement-breakpoint
ALTER TABLE "point_grants" ADD CONSTRAINT "point_grants_created_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
