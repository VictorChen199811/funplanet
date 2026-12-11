-- 後台可以關掉前台顯示的遊戲；新加入的寶可夢骰先關著，準備好再到功能開關打開
ALTER TABLE "feature_flags" ADD COLUMN IF NOT EXISTS "hidden_games" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
UPDATE "feature_flags" SET "hidden_games" = array_append("hidden_games", 'pokemon_dice') WHERE NOT ('pokemon_dice' = ANY("hidden_games"));
