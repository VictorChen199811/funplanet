-- 資料修正：賽事 220 的冠亞軍登記反了，對調兩邊的名次與積分，並把決賽改判給原亞軍。
-- 團體賽同名次的隊員一起換；各名次的積分都要一致才換，資料不符預期時只留 NOTICE、不動任何資料。
-- 已結算的單場下注、猜前三名（冠亞軍都在前三）與結算時發的稱號不在這裡處理。
DO $$
DECLARE
  champ_points integer;
  runner_points integer;
  final_id integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "events" WHERE "id" = 220 AND "state" = 'finished') THEN
    RAISE NOTICE '0086: 賽事 220 不存在或尚未結算，略過';
    RETURN;
  END IF;
  IF (SELECT count(DISTINCT "points") FROM "entries" WHERE "event_id" = 220 AND "final_rank" = 1) <> 1
     OR (SELECT count(DISTINCT "points") FROM "entries" WHERE "event_id" = 220 AND "final_rank" = 2) <> 1 THEN
    RAISE NOTICE '0086: 賽事 220 的冠軍或亞軍資料不符預期，略過';
    RETURN;
  END IF;

  SELECT max("points") INTO champ_points FROM "entries" WHERE "event_id" = 220 AND "final_rank" = 1;
  SELECT max("points") INTO runner_points FROM "entries" WHERE "event_id" = 220 AND "final_rank" = 2;

  -- 決賽：最後一場由原冠軍勝原亞軍的對戰（雙敗的冠軍賽重賽也是這場），改判並對調比分
  SELECT m."id" INTO final_id
  FROM "matches" m
  JOIN "entries" w ON w."id" = m."winner_entry_id" AND w."final_rank" = 1
  JOIN "entries" l ON l."id" = CASE WHEN m."winner_entry_id" = m."player1_entry_id" THEN m."player2_entry_id" ELSE m."player1_entry_id" END
                  AND l."final_rank" = 2
  WHERE m."event_id" = 220 AND m."status" = 'done'
  ORDER BY m."completed_at" DESC NULLS LAST, m."round" DESC
  LIMIT 1;

  IF final_id IS NOT NULL THEN
    UPDATE "matches"
    SET "winner_entry_id" = CASE WHEN "winner_entry_id" = "player1_entry_id" THEN "player2_entry_id" ELSE "player1_entry_id" END,
        "score1" = "score2",
        "score2" = "score1",
        "updated_at" = now()
    WHERE "id" = final_id;
  END IF;

  UPDATE "entries"
  SET "final_rank" = CASE "final_rank" WHEN 1 THEN 2 ELSE 1 END,
      "points" = CASE "final_rank" WHEN 1 THEN runner_points ELSE champ_points END
  WHERE "event_id" = 220 AND "final_rank" IN (1, 2);
END $$;
