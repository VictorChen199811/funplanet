-- 團體賽買命：隊長整隊再報名時建立新隊伍，記著第一次報名的那隊，開賽時首輪不讓同一隊的兩次報名碰頭
ALTER TABLE "event_squads" ADD COLUMN "origin_squad_id" integer REFERENCES "event_squads"("id") ON DELETE SET NULL;
