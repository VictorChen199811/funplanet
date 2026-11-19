ALTER TABLE "event_squads" ADD COLUMN "captain_entry_id" integer;
--> statement-breakpoint
ALTER TABLE "event_squads" ADD COLUMN "join_code" text;
--> statement-breakpoint
UPDATE "event_squads" SET "join_code" = upper(substr(md5(random()::text || "id"::text), 1, 6)) WHERE "join_code" IS NULL;
--> statement-breakpoint
ALTER TABLE "event_squads" ALTER COLUMN "join_code" SET NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "event_squads_event_code_idx" ON "event_squads" ("event_id", "join_code");
