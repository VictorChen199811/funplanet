ALTER TABLE events ADD COLUMN points_rule jsonb;
--> statement-breakpoint
UPDATE events SET points_rule = seasons.points_rule FROM seasons WHERE events.season_id = seasons.id;
--> statement-breakpoint
ALTER TABLE seasons DROP COLUMN points_rule;
