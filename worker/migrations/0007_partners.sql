-- Partners (influencers) and their gift links.
-- A partner has a share link (/?ref=<slug>) whose visits, words and sales are counted,
-- and gift links (/?invite=<code>): each gives one free gold word, once, for 10 days.
CREATE TABLE partners (
  slug TEXT PRIMARY KEY,                 -- a-z 0-9 _ - , used in /?ref=
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  visits INTEGER NOT NULL DEFAULT 0      -- browsers that first arrived through the share link
);
CREATE TABLE invites (
  code TEXT PRIMARY KEY,                 -- 10 characters, shown as XXXXX-XXXXX
  partner TEXT REFERENCES partners(slug),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  word_number INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0
);
-- Which partner brought a word or an order (first visit through /?ref=, kept 30 days in the browser).
ALTER TABLE words ADD COLUMN ref TEXT;
ALTER TABLE orders ADD COLUMN ref TEXT;
CREATE INDEX words_ref ON words(ref) WHERE ref IS NOT NULL;
CREATE INDEX orders_ref ON orders(ref) WHERE ref IS NOT NULL;
CREATE INDEX invites_partner ON invites(partner);
