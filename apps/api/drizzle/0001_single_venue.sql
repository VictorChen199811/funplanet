WITH keep AS (
  SELECT id FROM venues ORDER BY sort, id LIMIT 1
)
UPDATE events SET venue_id = (SELECT id FROM keep)
WHERE venue_id IS DISTINCT FROM (SELECT id FROM keep);
--> statement-breakpoint
WITH keep AS (
  SELECT id FROM venues ORDER BY sort, id LIMIT 1
)
UPDATE teams SET venue_id = (SELECT id FROM keep)
WHERE venue_id IS NOT NULL AND venue_id IS DISTINCT FROM (SELECT id FROM keep);
--> statement-breakpoint
UPDATE seasons SET qualifiers = jsonb_build_object(
  'individual', COALESCE((qualifiers #>> '{individual,taipei}')::int, 0),
  'team', COALESCE((qualifiers #>> '{team,taipei}')::int, 0)
)
WHERE jsonb_typeof(qualifiers -> 'individual') = 'object';
--> statement-breakpoint
WITH keep AS (
  SELECT id FROM venues ORDER BY sort, id LIMIT 1
)
DELETE FROM venues WHERE id NOT IN (SELECT id FROM keep);
