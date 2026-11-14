ALTER TABLE "seasons" ADD COLUMN "rank_zero_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL;
