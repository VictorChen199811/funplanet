-- 既有賽季維持全員計分
ALTER TABLE "seasons" ADD COLUMN "team_scoring_limit" integer CHECK ("team_scoring_limit" > 0);
