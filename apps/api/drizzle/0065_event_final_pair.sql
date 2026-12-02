-- 站長帳號 admin 指定的兩位會員（user id）：開賽時排在單淘汰籤表的不同半區，最快只會在冠亞戰相遇
ALTER TABLE "events" ADD COLUMN "final_pair" jsonb;
