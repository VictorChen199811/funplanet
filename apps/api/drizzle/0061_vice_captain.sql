-- 副隊長：由隊長或管理員指定，每支戰隊最多 2 位；換隊時自動取消
ALTER TABLE "users" ADD COLUMN "vice_captain" boolean DEFAULT false NOT NULL;
