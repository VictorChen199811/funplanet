DELETE FROM "custom_titles" WHERE "static_path" IS NULL;
--> statement-breakpoint
ALTER TABLE "custom_titles" DROP COLUMN "name";
--> statement-breakpoint
ALTER TABLE "custom_titles" DROP COLUMN "description";
--> statement-breakpoint
ALTER TABLE "custom_titles" DROP COLUMN "category";
--> statement-breakpoint
ALTER TABLE "custom_titles" DROP COLUMN "tier";
--> statement-breakpoint
ALTER TABLE "custom_titles" ALTER COLUMN "static_path" SET NOT NULL;
