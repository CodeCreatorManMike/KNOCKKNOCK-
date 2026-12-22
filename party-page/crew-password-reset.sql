CREATE TABLE IF NOT EXISTS crew_password_resets (
  token TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  issued INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS crew_reset_email ON crew_password_resets(email,issued);
CREATE INDEX IF NOT EXISTS crew_reset_expiry ON crew_password_resets(expires);

-- Password updates revoke every reset link and active session in the same transaction.
CREATE TRIGGER IF NOT EXISTS crew_reset_revoke AFTER UPDATE OF hash ON crew_users
WHEN NEW.hash <> OLD.hash
BEGIN
  DELETE FROM crew_password_resets WHERE email=NEW.email;
  DELETE FROM crew_sessions WHERE user=NEW.email;
END;
