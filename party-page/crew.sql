CREATE TABLE IF NOT EXISTS crew_invites(email TEXT PRIMARY KEY,token TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS crew_users(email TEXT PRIMARY KEY,salt TEXT NOT NULL,hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS crew_sessions(token TEXT PRIMARY KEY,user TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS crew_attempts(bucket TEXT PRIMARY KEY,count INTEGER NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS crew_events(id TEXT PRIMARY KEY,name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS crew_links(
  user TEXT NOT NULL,event TEXT NOT NULL,url TEXT NOT NULL UNIQUE,
  sold INTEGER NOT NULL CHECK(sold>=0),settled INTEGER NOT NULL CHECK(settled BETWEEN 0 AND sold),
  revision INTEGER NOT NULL, PRIMARY KEY(user,event)
);
CREATE TABLE IF NOT EXISTS crew_payouts(
  id TEXT PRIMARY KEY,user TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),
  status TEXT NOT NULL CHECK(status IN ('pending','paid')),created TEXT NOT NULL,bank TEXT,
  monday_id TEXT
);
CREATE INDEX IF NOT EXISTS crew_payout_user ON crew_payouts(user);
DROP VIEW IF EXISTS crew_balance;
CREATE VIEW crew_balance AS
WITH totals AS (
  SELECT user, SUM(settled) AS tickets FROM crew_links GROUP BY user
), earnings AS (
  SELECT user, 100*tickets + 300*(tickets>=10) + 700*(tickets>=25)
    + 1000*(tickets>=50) + 2000*(tickets>=100) AS amount FROM totals
)
SELECT u.email,COALESCE(e.amount,0) - COALESCE(
  (SELECT SUM(amount) FROM crew_payouts WHERE user=u.email),0) AS available
FROM crew_users u LEFT JOIN earnings e ON u.email=e.user;
CREATE TABLE IF NOT EXISTS crew_help (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, topic TEXT NOT NULL, message TEXT NOT NULL,
  created TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS crew_access_sessions(token TEXT PRIMARY KEY,expires INTEGER NOT NULL);
