// Paddle: signature check, price check, turning a paid order into a word.
import { refreshCaches } from './cache';
import type { Env } from './env';
import { hmac, now, safeEqual } from './http';
import { NEXT_GOLD, NEXT_PLAIN } from './numbering';

export function priceFor(env: Env, tier: number): string | undefined {
  return ({ 5: env.PADDLE_PRICE_5, 10: env.PADDLE_PRICE_10 } as Record<number, string | undefined>)[tier];
}

// ───────────── the sentence ─────────────
/** Turns a paid order into a word. Idempotent: a repeated webhook returns the same number. */
export async function finalizeOrder(env: Env, orderId: string, txnId: string) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE orders SET status = 'completed', paddle_txn_id = ?2, completed_at = ?3 WHERE id = ?1 AND status <> 'completed'`).bind(orderId, txnId, t),
    env.DB.prepare(
      `INSERT OR IGNORE INTO words (number, order_id, word, tier, handle, country, lang, created_at, ref)
       SELECT CASE WHEN tier = 10 THEN ${NEXT_GOLD} ELSE ${NEXT_PLAIN} END, id, word, tier, handle, country, lang, ?2, ref
       FROM orders WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM words WHERE order_id = ?1)`
    ).bind(orderId, t),
  ]);
  await refreshCaches(env);
  return env.DB.prepare(`SELECT number FROM words WHERE order_id = ?1`).bind(orderId).first<{ number: number }>();
}

// ───────────── Paddle ─────────────
/** Paddle-Signature: "ts=…;h1=…", where h1 = HMAC-SHA256(secret, `${ts}:${rawBody}`). */
export async function verifyPaddle(env: Env, header: string | null, body: string) {
  if (!env.PADDLE_WEBHOOK_SECRET || !header) return false;
  const pairs = header.split(';').map((p) => p.split('=') as [string, string]);
  const ts = pairs.find(([k]) => k === 'ts')?.[1];
  const sigs = pairs.filter(([k, v]) => k === 'h1' && v).map(([, v]) => v);   // two h1 values while a secret is rotated
  if (!ts || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // replay window: 5 minutes
  const expected = await hmac(env.PADDLE_WEBHOOK_SECRET, `${ts}:${body}`);
  return sigs.some((h) => safeEqual(expected, h));
}

export type PaddleTxn = {
  id: string;
  status: string;
  currency_code?: string;
  custom_data?: { order_id?: string } | null;
  items?: { price?: { id?: string }; quantity?: number }[];
  details?: { totals?: { subtotal?: string; total?: string } };
};

export type PaddleAdjustment = { action?: string; status?: string; transaction_id?: string };

/** A transaction only counts if it paid the exact catalog price of the order's tier, once. */
export function txnMatchesOrder(env: Env, txn: PaddleTxn, order: { tier: number }) {
  const items = txn.items ?? [];
  return (
    (txn.status === 'completed' || txn.status === 'paid') &&
    items.length === 1 &&
    (items[0].quantity ?? 1) === 1 &&
    items[0].price?.id === priceFor(env, order.tier)
  );
}
