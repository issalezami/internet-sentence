-- The Internet Sentence — Cloudflare D1 schema

-- One row per checkout attempt. Never sent to the browser.
CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,
  word          TEXT NOT NULL,
  tier          INTEGER NOT NULL CHECK (tier IN (1, 5, 10)),
  handle        TEXT,
  country       TEXT NOT NULL,
  lang          TEXT NOT NULL DEFAULT 'en',
  ip_hash       TEXT,
  status        TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'completed', 'failed')),
  paddle_txn_id TEXT UNIQUE,
  created_at    TEXT NOT NULL,
  completed_at  TEXT
);
CREATE INDEX IF NOT EXISTS orders_ip ON orders (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS orders_status ON orders (status, created_at);

-- The sentence. `number` IS the word number (#1, #2, …): AUTOINCREMENT never reuses or repeats one.
CREATE TABLE IF NOT EXISTS words (
  number      INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    TEXT NOT NULL UNIQUE,
  word        TEXT NOT NULL,
  tier        INTEGER NOT NULL,
  handle      TEXT,
  country     TEXT NOT NULL,
  lang        TEXT,
  hidden      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS words_country ON words (country);
CREATE INDEX IF NOT EXISTS words_gold ON words (tier, created_at);

-- Word #1: the founder's opening word, so the sentence is never empty. Change it before launch if you like.
INSERT OR IGNORE INTO orders (id, word, tier, handle, country, lang, status, created_at, completed_at)
VALUES ('founder', 'Once', 10, 'issalezami', 'OM', 'en', 'completed', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
INSERT OR IGNORE INTO words (order_id, word, tier, handle, country, lang, created_at)
VALUES ('founder', 'Once', 10, 'issalezami', 'OM', 'en', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
