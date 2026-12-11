-- The whole-sentence page marks every gold word on its overview; read them through an index, not a scan.
CREATE INDEX IF NOT EXISTS words_tier_num ON words (tier, number);
