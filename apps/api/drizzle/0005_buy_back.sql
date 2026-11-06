ALTER TABLE "entries" ADD COLUMN "life" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS "entries_event_user_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX "entries_event_user_life_idx" ON "entries" USING btree ("event_id","user_id","life");
--> statement-breakpoint
UPDATE "events" SET "format_options" = "format_options" || '{"maxEntries":1}'::jsonb
WHERE NOT ("format_options" ? 'maxEntries');
--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "format_options" SET DEFAULT '{"seeding":"random","thirdPlaceMatch":true,"swissRounds":4,"pointsToWin":4,"placings":null,"playoffSize":null,"maxEntries":1}'::jsonb;
