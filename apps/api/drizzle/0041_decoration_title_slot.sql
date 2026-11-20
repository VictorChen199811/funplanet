ALTER TABLE "users" ADD COLUMN "equipped_decoration_title_id" text;
--> statement-breakpoint
UPDATE "users" SET "equipped_decoration_title_id" = "equipped_title_id", "equipped_title_id" = NULL
WHERE "equipped_title_id" IN (SELECT "id" FROM "custom_titles");
