CREATE TABLE heats (
  id serial PRIMARY KEY,
  event_id integer NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  round integer NOT NULL,
  slot integer NOT NULL,
  final boolean NOT NULL DEFAULT false,
  advance integer NOT NULL,
  seats jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  locked_by_staff_id integer REFERENCES staff_accounts(id),
  locked_at timestamptz,
  judged_by_staff_id integer REFERENCES staff_accounts(id),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX heats_position_idx ON heats (event_id, round, slot);
--> statement-breakpoint
CREATE TABLE heat_lanes (
  id serial PRIMARY KEY,
  heat_id integer NOT NULL REFERENCES heats(id) ON DELETE CASCADE,
  lane integer NOT NULL,
  entry_id integer REFERENCES entries(id),
  place integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX heat_lanes_lane_idx ON heat_lanes (heat_id, lane);
--> statement-breakpoint
UPDATE events
SET format = 'heats',
    format_options = format_options || '{"heatSize": 4, "heatAdvance": 2}'::jsonb
WHERE game = 'mini4wd' AND roster_built_at IS NULL;
