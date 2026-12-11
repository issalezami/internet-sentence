-- Remember when a paid order was refunded (or charged back), so the admin dashboard can
-- tell refunded words from words hidden by moderation, and count money that was returned.
ALTER TABLE orders ADD COLUMN refunded_at TEXT;
