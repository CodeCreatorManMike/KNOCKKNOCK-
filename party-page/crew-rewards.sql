-- Apply after crew.sql. Cash values are in pence, lifetime milestones are incremental.
CREATE TABLE IF NOT EXISTS crew_milestones (
  tickets INTEGER PRIMARY KEY, name TEXT NOT NULL, bonus INTEGER NOT NULL
);
INSERT OR IGNORE INTO crew_milestones VALUES
  (10,'First round',300),(25,'Flash mob',700),(50,'Headliner',1000),(100,'Disco royalty',2000);

CREATE TABLE IF NOT EXISTS crew_sync (
  day TEXT PRIMARY KEY, attempts INTEGER NOT NULL, started INTEGER NOT NULL,
  state TEXT NOT NULL, detail TEXT, finished INTEGER
);
CREATE TABLE IF NOT EXISTS crew_mail (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL,
  payout TEXT, retry_at INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  receipt TEXT, sent_at INTEGER
);
CREATE TABLE IF NOT EXISTS crew_cancelled (
  id TEXT PRIMARY KEY, cancelled_at INTEGER NOT NULL
);
DROP VIEW IF EXISTS crew_balance;
CREATE VIEW crew_balance AS
WITH totals AS (
  SELECT user,SUM(sold) sold,SUM(settled) settled FROM crew_links GROUP BY user
), reserved AS (
  SELECT user,SUM(amount) amount FROM crew_payouts p
  WHERE NOT EXISTS (SELECT 1 FROM crew_cancelled c WHERE c.id=p.id) GROUP BY user
), rewards AS (
  SELECT u.email,COALESCE(t.sold,0) sold,COALESCE(t.settled,0) settled,
    COALESCE((SELECT SUM(bonus) FROM crew_milestones WHERE tickets<=t.sold),0) earned,
    COALESCE((SELECT SUM(bonus) FROM crew_milestones WHERE tickets<=t.settled),0) confirmed,
    COALESCE(r.amount,0) reserved
  FROM crew_users u LEFT JOIN totals t ON t.user=u.email LEFT JOIN reserved r ON r.user=u.email
)
SELECT *,earned-reserved AS available FROM rewards;

-- A saved request and its notification must commit together.
CREATE TRIGGER IF NOT EXISTS crew_payout_mail AFTER INSERT ON crew_payouts
BEGIN
  INSERT INTO crew_mail(id,subject,body,payout) VALUES(
    'request-'||NEW.id,'Knock Knock bonus request — £'||printf('%.2f',NEW.amount/100.0),
    NEW.user||' requested £'||printf('%.2f',NEW.amount/100.0)||' in extra bonuses.'||char(10)||
    'Reference '||NEW.id||char(10)||'Verify settled sales and check your bank before paying. '||
    'The attachment contains encrypted bank details. Open the request in Backstage to view them.'||char(10)||
    'https://knockknockox.com/crew/admin.html?page=payouts&id='||NEW.id,NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS crew_paid_mail AFTER UPDATE OF status ON crew_payouts
WHEN NEW.status='paid' AND OLD.status='pending'
BEGIN
  INSERT INTO crew_mail(id,subject,body) VALUES(
    'paid-'||NEW.id,'Knock Knock bonus marked paid',
    NEW.user||' · £'||printf('%.2f',NEW.amount/100.0)||' · '||NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS crew_cancel_request AFTER INSERT ON crew_cancelled
BEGIN
  UPDATE crew_payouts SET bank=NULL WHERE id=NEW.id;
  INSERT INTO crew_mail(id,subject,body) VALUES(
    'cancelled-'||NEW.id,'Knock Knock bonus request cancelled','Reference '||NEW.id||'. Check the payout history before issuing any transfer.');
END;

CREATE TABLE IF NOT EXISTS crew_prices (
  event TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0),
  quantity INTEGER NOT NULL CHECK(quantity>0), PRIMARY KEY(event,price)
);
INSERT OR IGNORE INTO crew_prices VALUES ('NIGHT_SHIFT',500,75),('NIGHT_SHIFT',750,200),('NIGHT_SHIFT',1000,75);
CREATE TABLE IF NOT EXISTS crew_payments (
  id TEXT PRIMARY KEY, paid_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS crew_track_payment AFTER UPDATE OF status ON crew_payouts
WHEN NEW.status='paid' AND OLD.status='pending'
BEGIN
  INSERT INTO crew_payments VALUES(NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;

CREATE TABLE IF NOT EXISTS crew_rep_finance (
  event TEXT PRIMARY KEY, reported_at INTEGER NOT NULL, sales INTEGER NOT NULL,
  gross INTEGER NOT NULL CHECK(gross>=0), commission INTEGER NOT NULL CHECK(commission>=0)
);
