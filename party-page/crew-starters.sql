CREATE TABLE IF NOT EXISTS crew_starter_queue (
  email TEXT PRIMARY KEY, created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TRIGGER IF NOT EXISTS crew_starter_onboarding AFTER INSERT ON crew_users
WHEN NEW.email NOT LIKE '%.test' AND NEW.email<>'knockknockox@gmail.com'
BEGIN
  INSERT OR IGNORE INTO crew_starter_queue(email) VALUES(NEW.email);
END;

CREATE TABLE IF NOT EXISTS crew_redeemed_starters (
  code TEXT PRIMARY KEY
);
