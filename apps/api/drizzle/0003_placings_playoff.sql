ALTER TABLE "matches" ADD COLUMN "stage" text DEFAULT 'main' NOT NULL;
--> statement-breakpoint
UPDATE "matches" SET "bracket" = 'p3-4' WHERE "bracket" = 'third';
--> statement-breakpoint
DROP INDEX IF EXISTS "matches_position_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX "matches_position_idx" ON "matches" USING btree ("event_id","stage","bracket","round","slot");
--> statement-breakpoint
UPDATE "events" SET "format_options" = '{"placings":null,"playoffSize":null}'::jsonb || "format_options"
WHERE NOT ("format_options" ? 'placings') OR NOT ("format_options" ? 'playoffSize');
--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "format_options" SET DEFAULT '{"seeding":"random","thirdPlaceMatch":true,"swissRounds":4,"pointsToWin":4,"placings":null,"playoffSize":null}'::jsonb;
