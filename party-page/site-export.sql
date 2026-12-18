CREATE TABLE IF NOT EXISTS board_exports (
  kind TEXT NOT NULL, source TEXT NOT NULL, state TEXT NOT NULL DEFAULT '',
  item TEXT, retry_after INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(kind,source)
);
-- Read historical item IDs on databases where the previous exporter ran.
CREATE TABLE IF NOT EXISTS monday_sync (
  entry_id INTEGER PRIMARY KEY, item TEXT, done INTEGER DEFAULT 0, retry_after INTEGER DEFAULT 0
);
