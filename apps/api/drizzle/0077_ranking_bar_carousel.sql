-- 姓名條輪播：有值代表選手把這條放進輪播，數字小的先播；沒有輪播時全部為 null，只顯示 users.equipped_ranking_bar_id
ALTER TABLE "user_ranking_bars" ADD COLUMN IF NOT EXISTS "carousel_position" integer;
