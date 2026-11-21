-- 參賽積分：完賽結算時每位參賽選手各加這麼多賽季積分（不論名次，買幾次命就加幾次），作為賽季末衝刺的選項；0 表示不給
ALTER TABLE "events" ADD COLUMN "attendance_points" integer DEFAULT 0 NOT NULL;
