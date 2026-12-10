-- One free word per device. device_hash = SHA-256 of the random device cookie (salted).
CREATE TABLE IF NOT EXISTS free_claims (
  device_hash TEXT PRIMARY KEY,
  ip_hash     TEXT NOT NULL,
  word_number INTEGER,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS free_claims_ip ON free_claims (ip_hash, created_at);
