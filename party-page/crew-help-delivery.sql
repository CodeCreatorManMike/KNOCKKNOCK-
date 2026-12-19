CREATE TABLE IF NOT EXISTS crew_help_delivery (
  id TEXT PRIMARY KEY,
  gmail_id TEXT,
  retry_at INTEGER NOT NULL DEFAULT 0
);
