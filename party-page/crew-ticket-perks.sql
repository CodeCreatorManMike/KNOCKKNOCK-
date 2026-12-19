CREATE TABLE IF NOT EXISTS crew_ticket_perks (
  email TEXT PRIMARY KEY,
  starter_code TEXT NOT NULL UNIQUE,
  starter_active INTEGER NOT NULL DEFAULT 0,
  bonus_code TEXT UNIQUE,
  bonus_active INTEGER NOT NULL DEFAULT 0,
  unlocked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS crew_sale_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  event TEXT NOT NULL,
  revision INTEGER NOT NULL,
  tickets INTEGER NOT NULL,
  lifetime INTEGER NOT NULL,
  milestone INTEGER NOT NULL,
  message_id TEXT,
  retry_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE(email,event,revision)
);
CREATE TRIGGER IF NOT EXISTS crew_perks_new_user AFTER INSERT ON crew_users
BEGIN
  INSERT INTO crew_ticket_perks(email,starter_code) VALUES(NEW.email,'KK-'||upper(hex(randomblob(5)))) ON CONFLICT(email) DO NOTHING;
END;
CREATE TRIGGER IF NOT EXISTS crew_alert_new_sales AFTER INSERT ON crew_links WHEN NEW.sold>0
BEGIN
  INSERT INTO crew_ticket_perks(email,starter_code) VALUES(NEW.user,'KK-'||upper(hex(randomblob(5)))) ON CONFLICT(email) DO NOTHING;
  INSERT INTO crew_sale_alerts(email,event,revision,tickets,lifetime,milestone)
  SELECT NEW.user,NEW.event,NEW.revision,NEW.sold,SUM(sold),SUM(sold)>=10 AND NOT p.unlocked
  FROM crew_links JOIN crew_ticket_perks p ON p.email=NEW.user WHERE user=NEW.user GROUP BY p.unlocked ON CONFLICT(email,event,revision) DO NOTHING;
  UPDATE crew_ticket_perks SET unlocked=1 WHERE email=NEW.user AND (SELECT SUM(sold) FROM crew_links WHERE user=NEW.user)>=10;
END;
CREATE TRIGGER IF NOT EXISTS crew_alert_more_sales AFTER UPDATE OF sold ON crew_links WHEN NEW.sold>OLD.sold
BEGIN
  INSERT INTO crew_ticket_perks(email,starter_code) VALUES(NEW.user,'KK-'||upper(hex(randomblob(5)))) ON CONFLICT(email) DO NOTHING;
  INSERT INTO crew_sale_alerts(email,event,revision,tickets,lifetime,milestone)
  SELECT NEW.user,NEW.event,NEW.revision,NEW.sold-OLD.sold,SUM(sold),SUM(sold)>=10 AND NOT p.unlocked
  FROM crew_links JOIN crew_ticket_perks p ON p.email=NEW.user WHERE user=NEW.user GROUP BY p.unlocked ON CONFLICT(email,event,revision) DO NOTHING;
  UPDATE crew_ticket_perks SET unlocked=1 WHERE email=NEW.user AND (SELECT SUM(sold) FROM crew_links WHERE user=NEW.user)>=10;
END;
-- Pick up promoters who already reached the milestone before this migration.
INSERT OR IGNORE INTO crew_ticket_perks(email,starter_code)
SELECT user,'KK-'||upper(hex(randomblob(5))) FROM crew_links GROUP BY user;
INSERT OR IGNORE INTO crew_sale_alerts(email,event,revision,tickets,lifetime,milestone)
SELECT l.user,'',-1,0,SUM(l.sold),1 FROM crew_links l JOIN crew_ticket_perks p ON p.email=l.user
WHERE p.unlocked=0 GROUP BY l.user HAVING SUM(l.sold)>=10;
UPDATE crew_ticket_perks SET unlocked=1 WHERE email IN (SELECT user FROM crew_links GROUP BY user HAVING SUM(sold)>=10);
