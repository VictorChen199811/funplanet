-- 戰隊排行前三名的姓名條：沒有資料列時使用內建圖片
CREATE TABLE "team_ranking_bars" (
  "rank" integer PRIMARY KEY CHECK ("rank" BETWEEN 1 AND 3),
  "enabled" boolean DEFAULT true NOT NULL,
  "static_path" text,
  "animated_path" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
