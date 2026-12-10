-- Search inside the sentence: prefix lookups on words and names (case-insensitive for Latin letters),
-- and a country's newest words first.
CREATE INDEX IF NOT EXISTS words_word_nc ON words (word COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS words_handle_nc ON words (handle COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS words_country_num ON words (country, number);
