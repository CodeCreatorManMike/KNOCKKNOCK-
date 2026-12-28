CREATE TABLE IF NOT EXISTS finance_fixr (
  day TEXT PRIMARY KEY, checked INTEGER NOT NULL, tickets INTEGER NOT NULL CHECK(tickets>=0),
  gross INTEGER NOT NULL CHECK(gross>=0), commission INTEGER NOT NULL CHECK(commission>=0)
);
