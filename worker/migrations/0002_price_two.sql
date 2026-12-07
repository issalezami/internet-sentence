-- Cheapest word is now $2 (tiers: 2, 5, 10). SQLite cannot change a CHECK, so the orders table is rebuilt.
CREATE TABLE orders_new (
  id            TEXT PRIMARY KEY,
  word          TEXT NOT NULL,
  tier          INTEGER NOT NULL CHECK (tier IN (1, 2, 5, 10)),
  handle        TEXT,
  country       TEXT NOT NULL,
  lang          TEXT NOT NULL DEFAULT 'en',
  ip_hash       TEXT,
  status        TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'completed', 'failed')),
  paddle_txn_id TEXT UNIQUE,
  created_at    TEXT NOT NULL,
  completed_at  TEXT
);
INSERT INTO orders_new SELECT id, word, tier, handle, country, lang, ip_hash, status, paddle_txn_id, created_at, completed_at FROM orders;
DROP TABLE orders;
ALTER TABLE orders_new RENAME TO orders;
CREATE INDEX IF NOT EXISTS orders_ip ON orders (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS orders_status ON orders (status, created_at);
