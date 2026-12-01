-- 賽季開關：關閉後建立或修改賽事時不能再選這個賽季；既有賽事的歸屬不變
ALTER TABLE "seasons" ADD COLUMN "open_for_events" boolean DEFAULT true NOT NULL;
