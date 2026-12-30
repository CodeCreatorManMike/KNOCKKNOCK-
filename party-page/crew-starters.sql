CREATE TABLE IF NOT EXISTS crew_starter_queue (
  email TEXT PRIMARY KEY, created INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS crew_redeemed_starters (
  code TEXT PRIMARY KEY
);
