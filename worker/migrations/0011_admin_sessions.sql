-- 0011: admin sessions (short, revocable) and an audit log of admin actions.

-- One row per login. Only hashes are stored: the cookie value and the CSRF token never sit in the database.
CREATE TABLE admin_sessions (
  id_hash    TEXT PRIMARY KEY,
  csrf_hash  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  ip_hash    TEXT
);
CREATE INDEX admin_sessions_expires ON admin_sessions (expires_at);

-- Who did what in the dashboard, and failed logins. Kept one year (hourly cron).
CREATE TABLE admin_audit (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  action  TEXT NOT NULL,      -- login | login_failed | logout | hide | restore | partner_create | invite_create | invite_revoke
  target  TEXT,
  detail  TEXT,
  via     TEXT,               -- session | token
  ip_hash TEXT
);
CREATE INDEX admin_audit_at ON admin_audit (at);
