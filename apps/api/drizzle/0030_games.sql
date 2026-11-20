ALTER TABLE events ADD COLUMN game text NOT NULL DEFAULT 'beyblade';
--> statement-breakpoint
ALTER TABLE season_point_adjustments ADD COLUMN game text NOT NULL DEFAULT 'beyblade';
--> statement-breakpoint
ALTER TABLE team_point_adjustments ADD COLUMN game text NOT NULL DEFAULT 'beyblade';
--> statement-breakpoint
CREATE INDEX events_game_idx ON events (game);
