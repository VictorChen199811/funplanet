-- 單場賠率改成依雙方歷史勝率計算，下注時鎖定；單位是百分之一倍，含本金
ALTER TABLE "match_bets" ADD COLUMN IF NOT EXISTS "odds" integer;
--> statement-breakpoint
-- 還沒結算的舊下注，照改版當下的下注比例鎖定賠率，至少 2 倍
UPDATE "match_bets" b
SET "odds" = greatest(200, (100 * p.total / p.side)::int)
FROM (
	SELECT x."id",
		(SELECT sum(y."amount") FROM "match_bets" y WHERE y."status" = 'open' AND y."match_id" = x."match_id" AND y."player1_entry_id" = x."player1_entry_id" AND y."player2_entry_id" = x."player2_entry_id") AS total,
		(SELECT sum(y."amount") FROM "match_bets" y WHERE y."status" = 'open' AND y."match_id" = x."match_id" AND y."player1_entry_id" = x."player1_entry_id" AND y."player2_entry_id" = x."player2_entry_id" AND y."entry_id" = x."entry_id") AS side
	FROM "match_bets" x
	WHERE x."status" = 'open' AND x."match_id" IS NOT NULL
) p
WHERE b."id" = p."id" AND b."odds" IS NULL;
--> statement-breakpoint
UPDATE "match_bets" SET "odds" = 200 WHERE "status" = 'open' AND "odds" IS NULL;
--> statement-breakpoint
ALTER TABLE "match_bets" ADD CONSTRAINT "match_bets_open_has_odds" CHECK ("match_bets"."status" <> 'open' OR "match_bets"."odds" IS NOT NULL);
