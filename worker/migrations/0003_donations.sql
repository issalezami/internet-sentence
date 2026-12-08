-- Every donation the site makes, published on /transparency with its receipt.
CREATE TABLE IF NOT EXISTS donations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  donated_at  TEXT    NOT NULL,                       -- ISO date of the donation
  cause       TEXT    NOT NULL CHECK (cause IN ('water','disaster','health','hunger','education','refugees')),
  org         TEXT    NOT NULL,                       -- organisation name, as on the receipt
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  receipt_url TEXT    NOT NULL,                       -- public link to the receipt (image/PDF)
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS donations_date ON donations (donated_at DESC);
