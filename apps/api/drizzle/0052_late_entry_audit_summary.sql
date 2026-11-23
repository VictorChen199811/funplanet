-- 稽核報表的「現場補報」內容只顯示賽事名稱；補報的選手與首輪對手原本寫在內容裡，先搬進 payload 保留
UPDATE "audit_logs" AS a
SET "payload" = a."payload" || jsonb_build_object('originalSummary', a."summary"),
	"summary" = e."name"
FROM "events" AS e
WHERE a."action" = 'event.late-entry'
	AND e."id"::text = a."entity_id"
	AND a."summary" <> e."name";
