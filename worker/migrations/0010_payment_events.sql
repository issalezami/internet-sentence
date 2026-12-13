-- 0010: a log of every Paddle event, money states on orders, and a checkout key
-- so a double click or a reload cannot open two checkouts for one word.

-- Every webhook Paddle sent, once (event_id is Paddle's own id), and what we did with it.
-- result: completed | duplicate_payment | mismatch | unknown_order | no_order | refunded |
--         partially_refunded | disputed | dispute_reversed | early_refund | pending | ignored
CREATE TABLE payment_events (
  event_id    TEXT PRIMARY KEY,
  event_type  TEXT NOT NULL,
  txn_id      TEXT,
  order_id    TEXT,
  occurred_at TEXT,
  received_at TEXT NOT NULL,
  result      TEXT NOT NULL
);
CREATE INDEX payment_events_txn ON payment_events (txn_id);
CREATE INDEX payment_events_order ON payment_events (order_id);
CREATE INDEX payment_events_result ON payment_events (result, received_at);

-- NULL = normal; refunded | partially_refunded | disputed. (orders.status keeps its old
-- values created/completed/failed, so pages and queries written for them still work.)
ALTER TABLE orders ADD COLUMN money_state TEXT;
-- Sent by the page for one draft; the same key returns the same order.
ALTER TABLE orders ADD COLUMN checkout_key TEXT;
CREATE UNIQUE INDEX orders_checkout_key ON orders (checkout_key) WHERE checkout_key IS NOT NULL;
