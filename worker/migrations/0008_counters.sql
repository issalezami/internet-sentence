-- Running totals per country, kept by triggers, so counting the sentence never scans the words table.
-- Before this, every new word made the next "total words / countries" request read every row
-- (a million rows at the goal). Now those numbers come from at most ~250 rows.
CREATE TABLE country_counts (
  country TEXT PRIMARY KEY,
  words INTEGER NOT NULL DEFAULT 0,   -- visible words (hidden = 0)
  gold INTEGER NOT NULL DEFAULT 0     -- visible gold words
);
INSERT INTO country_counts (country, words, gold)
  SELECT country, COUNT(*), SUM(tier = 10) FROM words WHERE hidden = 0 GROUP BY country;

CREATE TRIGGER words_count_insert AFTER INSERT ON words WHEN NEW.hidden = 0
BEGIN
  INSERT INTO country_counts (country, words, gold) VALUES (NEW.country, 1, NEW.tier = 10)
    ON CONFLICT (country) DO UPDATE SET words = words + 1, gold = gold + (NEW.tier = 10);
END;
CREATE TRIGGER words_count_hide AFTER UPDATE OF hidden ON words WHEN OLD.hidden <> NEW.hidden
BEGIN
  INSERT INTO country_counts (country, words, gold) VALUES (NEW.country, 0, 0) ON CONFLICT (country) DO NOTHING;
  UPDATE country_counts
    SET words = words + (CASE WHEN NEW.hidden = 0 THEN 1 ELSE -1 END),
        gold = gold + (CASE WHEN NEW.tier = 10 THEN (CASE WHEN NEW.hidden = 0 THEN 1 ELSE -1 END) ELSE 0 END)
    WHERE country = NEW.country;
END;
CREATE TRIGGER words_count_delete AFTER DELETE ON words WHEN OLD.hidden = 0
BEGIN
  UPDATE country_counts SET words = words - 1, gold = gold - (OLD.tier = 10) WHERE country = OLD.country;
END;

-- Covered by words_country_num (country, number) and no longer used (gold-today box was removed).
DROP INDEX IF EXISTS words_country;
DROP INDEX IF EXISTS words_gold;
