CREATE TABLE IF NOT EXISTS crew_fixr_reps (
  event TEXT NOT NULL,
  rep_id TEXT NOT NULL,
  email TEXT NOT NULL,
  sold INTEGER NOT NULL CHECK(sold BETWEEN 0 AND 1000000),
  reported_at INTEGER NOT NULL,
  PRIMARY KEY(event,rep_id),
  UNIQUE(event,email)
);

-- Existing sales and reward triggers consume the same ledger as manual updates.
-- A rep profile is an internal reference until a personal ticket link is assigned.
CREATE TRIGGER IF NOT EXISTS crew_fixr_rep_import AFTER INSERT ON crew_fixr_reps
WHEN EXISTS (SELECT 1 FROM crew_users WHERE email=NEW.email)
BEGIN
  INSERT INTO crew_links(user,event,url,sold,settled,revision)
  VALUES(NEW.email,NEW.event,CASE WHEN NEW.rep_id LIKE 'csv-%' THEN 'https://organiser.fixr.co/accounts/777354212/events/803611345/reps/manage#'||NEW.rep_id ELSE 'https://organiser.fixr.co/accounts/777354212/reps/'||NEW.rep_id END,NEW.sold,0,1)
  ON CONFLICT(user,event) DO UPDATE SET sold=excluded.sold,revision=1
  WHERE crew_links.revision=0 AND crew_links.sold=0 AND crew_links.settled=0;
END;

CREATE TRIGGER IF NOT EXISTS crew_fixr_rep_registration AFTER INSERT ON crew_users
BEGIN
  INSERT INTO crew_links(user,event,url,sold,settled,revision)
  SELECT email,event,CASE WHEN rep_id LIKE 'csv-%' THEN 'https://organiser.fixr.co/accounts/777354212/events/803611345/reps/manage#'||rep_id ELSE 'https://organiser.fixr.co/accounts/777354212/reps/'||rep_id END,sold,0,1
  FROM crew_fixr_reps WHERE email=NEW.email
  ON CONFLICT(user,event) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS crew_fixr_rep_refresh AFTER UPDATE OF sold ON crew_fixr_reps
WHEN EXISTS (SELECT 1 FROM crew_users WHERE email=NEW.email)
  AND NOT EXISTS (SELECT 1 FROM crew_corrections WHERE email=NEW.email AND expired IS NULL AND source=NEW.sold AND NEW.event='NIGHT_SHIFT')
BEGIN
  SELECT RAISE(ABORT,'Check settled totals') WHERE EXISTS (
    SELECT 1 FROM crew_links WHERE user=NEW.email AND event=NEW.event AND settled>NEW.sold
  );
  UPDATE crew_links SET sold=NEW.sold, revision=revision+1
  WHERE user=NEW.email AND event=NEW.event AND (sold<>NEW.sold OR revision=0);
END;
