CREATE TABLE IF NOT EXISTS crew_sheet_access (
  token TEXT PRIMARY KEY, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS crew_corrections (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, rep_id TEXT NOT NULL,
  source INTEGER NOT NULL, sold INTEGER NOT NULL, revision INTEGER NOT NULL,
  reason TEXT NOT NULL, created INTEGER NOT NULL, expired INTEGER,
  UNIQUE(email,revision)
);
CREATE UNIQUE INDEX IF NOT EXISTS crew_current_correction ON crew_corrections(email) WHERE expired IS NULL;

CREATE TRIGGER IF NOT EXISTS crew_apply_correction AFTER INSERT ON crew_corrections
BEGIN
  SELECT RAISE(ABORT,'Stale correction') WHERE NOT EXISTS (
    SELECT 1 FROM crew_links l JOIN crew_fixr_reps r ON r.email=l.user AND r.event=l.event
    JOIN crew_users u ON u.email=l.user
    WHERE l.event='NIGHT_SHIFT' AND l.user=NEW.email AND r.rep_id=NEW.rep_id
      AND l.revision=NEW.revision AND r.sold=NEW.source AND NEW.sold>=l.settled
  );
  UPDATE crew_links SET sold=NEW.sold,revision=revision+1 WHERE user=NEW.email AND event='NIGHT_SHIFT';
  INSERT INTO crew_mail(id,subject,body) VALUES('adjust-'||NEW.id,'Night Shift sales correction',
    NEW.email||' · FIXR '||NEW.source||' · dashboard '||NEW.sold||' · '||NEW.reason);
END;

CREATE TRIGGER IF NOT EXISTS crew_expire_correction AFTER UPDATE OF sold ON crew_fixr_reps
WHEN NEW.sold<>OLD.sold AND NEW.event='NIGHT_SHIFT'
BEGIN
  INSERT INTO crew_mail(id,subject,body)
    SELECT 'expire-'||id,'FIXR sales changed after a correction',
      email||' · previous correction '||sold||' · new FIXR count '||NEW.sold||'. Review the dashboard.'
    FROM crew_corrections WHERE email=NEW.email AND expired IS NULL;
  UPDATE crew_corrections SET expired=unixepoch() WHERE email=NEW.email AND expired IS NULL;
END;

DROP TRIGGER IF EXISTS crew_fixr_rep_refresh;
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
