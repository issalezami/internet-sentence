-- 0012: Creem replaces Paddle as the payment provider.
-- The payment id column gets a neutral name (it now holds the Creem order id), and every
-- order keeps the id of its latest Creem checkout so the hourly check can ask Creem about it.
ALTER TABLE orders RENAME COLUMN paddle_txn_id TO pay_txn_id;
ALTER TABLE orders ADD COLUMN pay_checkout_id TEXT;
CREATE INDEX orders_waiting_checkout ON orders (created_at) WHERE pay_checkout_id IS NOT NULL AND pay_txn_id IS NULL;
