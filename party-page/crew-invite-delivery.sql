CREATE TABLE IF NOT EXISTS crew_invite_delivery (
  email TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  state TEXT NOT NULL,
  attempted INTEGER NOT NULL,
  gmail_id TEXT,
  issued_token TEXT,
  expires INTEGER
);
