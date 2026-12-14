-- Finances for the crew admin. Money is whole pence.
-- Line ids, years and who-paid rules live in finance.mjs.
CREATE TABLE IF NOT EXISTS finance_entries(
  id TEXT PRIMARY KEY,date TEXT NOT NULL,what TEXT NOT NULL,line TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount>0),
  paid_by TEXT NOT NULL DEFAULT '',paid_back INTEGER NOT NULL DEFAULT 0 CHECK(paid_back IN (0,1)),
  receipt TEXT NOT NULL DEFAULT '' CHECK(receipt IN ('','saved','missing')),
  event TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '',created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS finance_subscriptions(
  id TEXT PRIMARY KEY,service TEXT NOT NULL,purpose TEXT NOT NULL DEFAULT '',line TEXT NOT NULL,
  price INTEGER CHECK(price>0),billing TEXT NOT NULL CHECK(billing IN ('monthly','quarterly','yearly')),
  status TEXT NOT NULL CHECK(status IN ('active','trial','check','cancelled')),
  starts TEXT NOT NULL DEFAULT '',ends TEXT NOT NULL DEFAULT '',
  paid_by TEXT NOT NULL,paid_back_to TEXT NOT NULL DEFAULT '',created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS finance_manual(
  line TEXT NOT NULL,year INTEGER NOT NULL CHECK(year BETWEEN 1 AND 3),
  amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(line,year)
);
-- Starter rows, only while the list is empty.
INSERT INTO finance_subscriptions(id,service,purpose,line,billing,status,paid_by,created)
SELECT column1,column2,column3,'subscriptions','monthly','check','Business account','2026-12-14T00:00:00.000Z'
FROM (VALUES
  ('00000000-0000-4000-8000-000000000001','Domain name','Website address'),
  ('00000000-0000-4000-8000-000000000002','Cloudflare','Runs the website'),
  ('00000000-0000-4000-8000-000000000003','monday.com','Boards and payouts'),
  ('00000000-0000-4000-8000-000000000004','ChatGPT','Design and writing'))
WHERE NOT EXISTS(SELECT 1 FROM finance_subscriptions);
