-- 站長專屬功能不留稽核紀錄：一次性刪除先前寫入的以會員角度檢視、以其他身分檢視後台、指定冠亞戰對手的紀錄
DELETE FROM "audit_logs" WHERE "action" IN ('member.view-as.start', 'member.view-as.end', 'staff.view-as.start', 'staff.view-as.end', 'event.final-pair');
