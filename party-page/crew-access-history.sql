CREATE TABLE IF NOT EXISTS crew_access_history(email TEXT PRIMARY KEY, invited INTEGER, invitations INTEGER NOT NULL DEFAULT 0, activated INTEGER, last_login INTEGER);
CREATE TRIGGER IF NOT EXISTS crew_note_invite AFTER INSERT ON crew_invites BEGIN
  INSERT INTO crew_access_history(email,invited,invitations) VALUES(NEW.email,unixepoch(),1)
  ON CONFLICT(email) DO UPDATE SET invited=excluded.invited,invitations=invitations+1;
END;
CREATE TRIGGER IF NOT EXISTS crew_note_activation AFTER INSERT ON crew_users BEGIN
  INSERT INTO crew_access_history(email,activated) VALUES(NEW.email,unixepoch())
  ON CONFLICT(email) DO UPDATE SET activated=excluded.activated;
END;
CREATE TRIGGER IF NOT EXISTS crew_note_login AFTER INSERT ON crew_sessions BEGIN
  INSERT INTO crew_access_history(email,last_login) VALUES(NEW.user,unixepoch())
  ON CONFLICT(email) DO UPDATE SET last_login=excluded.last_login;
END;
