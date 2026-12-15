-- Apply once to the existing D1 database before deploying the operations dashboard.
CREATE TABLE IF NOT EXISTS ops_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_promoters (email TEXT PRIMARY KEY, tier_override INTEGER CHECK(tier_override BETWEEN 1 AND 4));
CREATE TABLE IF NOT EXISTS ops_assets (id TEXT PRIMARY KEY, event TEXT NOT NULL, event_name TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('story','message','other')), content TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS ops_slots (id TEXT PRIMARY KEY, dj_id TEXT NOT NULL, dj_name TEXT NOT NULL, event TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_venues (id TEXT PRIMARY KEY, name TEXT NOT NULL, image TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT '', contacts TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, kind TEXT, received TEXT, details TEXT);
