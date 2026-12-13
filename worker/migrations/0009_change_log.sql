-- 0009: a change log for live updates, page versions for cached sentence pages,
-- operation ids for free and gift claims, and removal of the 0001 example word.

-- 0001 seeded an example word ('Habibi', order 'founder') into every new database.
-- New environments should start empty. On the live database these rows were already
-- removed, so these two statements change nothing there.
DELETE FROM words WHERE order_id = 'founder' AND word = 'Habibi';
DELETE FROM orders WHERE id = 'founder' AND word = 'Habibi';

-- Every change to the sentence, in order. seq is the version readers poll with:
-- "give me what changed after version N". Old rows are pruned by the hourly cron.
CREATE TABLE word_changes (
  seq    INTEGER PRIMARY KEY AUTOINCREMENT,
  number INTEGER NOT NULL,
  kind   TEXT NOT NULL CHECK (kind IN ('add', 'hide', 'show', 'delete')),
  at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX word_changes_at ON word_changes (at);

-- The version of each 500-word page = the seq of the last change inside it.
-- A cached page is stored under its version, so a late gold word or a hidden word
-- makes every instance load the page again. (500 = PAGE in worker/cache.ts.)
CREATE TABLE page_versions (
  p INTEGER PRIMARY KEY,
  v INTEGER NOT NULL
);

CREATE TRIGGER words_log_insert AFTER INSERT ON words
BEGIN
  INSERT INTO word_changes (number, kind) VALUES (NEW.number, 'add');
  INSERT INTO page_versions (p, v) VALUES ((NEW.number - 1) / 500, (SELECT MAX(seq) FROM word_changes))
    ON CONFLICT (p) DO UPDATE SET v = excluded.v;
END;
CREATE TRIGGER words_log_hide AFTER UPDATE OF hidden ON words WHEN OLD.hidden <> NEW.hidden
BEGIN
  INSERT INTO word_changes (number, kind) VALUES (NEW.number, CASE WHEN NEW.hidden = 1 THEN 'hide' ELSE 'show' END);
  INSERT INTO page_versions (p, v) VALUES ((NEW.number - 1) / 500, (SELECT MAX(seq) FROM word_changes))
    ON CONFLICT (p) DO UPDATE SET v = excluded.v;
END;
CREATE TRIGGER words_log_delete AFTER DELETE ON words
BEGIN
  INSERT INTO word_changes (number, kind) VALUES (OLD.number, 'delete');
  INSERT INTO page_versions (p, v) VALUES ((OLD.number - 1) / 500, (SELECT MAX(seq) FROM word_changes))
    ON CONFLICT (p) DO UPDATE SET v = excluded.v;
END;

-- The request that claimed a free word or a gift link. The word is written only for
-- that request, in the same transaction, so a failure leaves nothing half-done.
ALTER TABLE free_claims ADD COLUMN op_id TEXT;
ALTER TABLE invites ADD COLUMN op_id TEXT;
