// Paddle: signature check, price check, turning a paid order into a word.
import { refreshCaches } from './cache';
import type { Env } from './env';
import { hmac, now, safeEqual } from './http';
import { NEXT_GOLD, NEXT_PLAIN } from './numbering';

export function priceFor(env: Env, tier: number): string | undefined {
  return ({ 5: env.PADDLE_PRICE_5, 10: env.PADDLE_PRICE_10 } as Record<number, string | undefined>)[tier];
}

// ───────────── the sentence ─────────────
/**
 * Turns a paid order into a word, in one transaction. Idempotent: a repeated webhook returns the same number.
 * If a refund for this transaction arrived first, the word is written hidden and the order marked refunded.
 */
export async function finalizeOrder(env: Env, orderId: string, txnId: string) {
  const t = now();
  const early = `EXISTS (SELECT 1 FROM payment_events WHERE txn_id = ?2 AND result = 'early_refund')`;
  await env.DB.batch([
    env.DB.prepare(`UPDATE orders SET status = 'completed', paddle_txn_id = ?2, completed_at = ?3,
        money_state = CASE WHEN ${early} THEN 'refunded' ELSE money_state END,
        refunded_at = CASE WHEN ${early} THEN ?3 ELSE refunded_at END
      WHERE id = ?1 AND status <> 'completed'`).bind(orderId, txnId, t),
    env.DB.prepare(
      `INSERT OR IGNORE INTO words (number, order_id, word, tier, handle, country, lang, created_at, ref, hidden)
       SELECT CASE WHEN tier = 10 THEN ${NEXT_GOLD} ELSE ${NEXT_PLAIN} END, id, word, tier, handle, country, lang, ?3, ref,
              CASE WHEN ${early} THEN 1 ELSE 0 END
       FROM orders WHERE id = ?1 AND paddle_txn_id = ?2 AND NOT EXISTS (SELECT 1 FROM words WHERE order_id = ?1)`
    ).bind(orderId, txnId, t),
  ]);
  await refreshCaches(env);
  return env.DB.prepare(`SELECT number FROM words WHERE order_id = ?1`).bind(orderId).first<{ number: number }>();
}

type PaddleEvent = { event_id?: string; event_type?: string; occurred_at?: string; data?: PaddleTxn & PaddleAdjustment };

/**
 * One webhook from Paddle: logged once by its event_id, then applied. Every step is idempotent, so two
 * deliveries of the same event racing each other still end in the same state.
 */
export async function handlePaddleEvent(env: Env, event: PaddleEvent) {
  const eventId = typeof event.event_id === 'string' ? event.event_id.slice(0, 80) : null;
  const type = String(event.event_type ?? '').slice(0, 60);
  if (eventId && (await env.DB.prepare(`SELECT 1 FROM payment_events WHERE event_id = ?1`).bind(eventId).first())) {
    return { duplicate: true };
  }
  const log = (result: string, txnId: string | null, orderId: string | null) =>
    eventId ? env.DB.prepare(`INSERT OR IGNORE INTO payment_events (event_id, event_type, txn_id, order_id, occurred_at, received_at, result)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`).bind(eventId, type, txnId, orderId, event.occurred_at ?? null, now(), result).run() : null;

  if (type === 'adjustment.created' || type === 'adjustment.updated') {
    const adj = (event.data ?? {}) as PaddleAdjustment;
    const txn = adj.transaction_id ?? null;
    const result = await applyAdjustment(env, adj);
    const order = txn ? await env.DB.prepare(`SELECT id FROM orders WHERE paddle_txn_id = ?1`).bind(txn).first<{ id: string }>() : null;
    await log(result, txn, order?.id ?? null);
    await refreshCaches(env);
    return { ok: true, result };
  }

  if (type !== 'transaction.completed' && type !== 'transaction.paid') { await log('ignored', null, null); return { ignored: type }; }
  const txn = event.data as PaddleTxn;
  const orderId = txn?.custom_data?.order_id ?? null;
  if (!orderId) { await log('no_order', txn?.id ?? null, null); return { ignored: 'no_order' }; }
  const order = await env.DB.prepare(`SELECT id, tier, status, paddle_txn_id FROM orders WHERE id = ?1`).bind(orderId)
    .first<{ id: string; tier: number; status: string; paddle_txn_id: string | null }>();
  if (!order) { await log('unknown_order', txn.id, orderId); return { ignored: 'unknown_order' }; }
  if (!txnMatchesOrder(env, txn, order)) {
    console.error('paddle mismatch', { orderId, txn: txn.id });
    await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE id = ?1 AND status = 'created'`).bind(orderId).run();
    await log('mismatch', txn.id, orderId);
    return { ignored: 'mismatch' };
  }
  // The order already became a word with another payment: this one is money to give back.
  if (order.status === 'completed' && order.paddle_txn_id && order.paddle_txn_id !== txn.id) {
    console.error('second payment for one order', { orderId, txn: txn.id });
    await log('duplicate_payment', txn.id, orderId);
    return { ok: true, result: 'duplicate_payment' };
  }
  const w = await finalizeOrder(env, order.id, txn.id);
  await log('completed', txn.id, orderId);
  return { ok: true, number: w?.number, result: 'completed' };
}

/**
 * Refunds and chargebacks. Only approved adjustments count. A full refund or a chargeback takes the word
 * out of the sentence (its number is never reused); a partial refund keeps it; a reversed chargeback
 * brings it back. An adjustment for a transaction we have not seen yet is remembered (early_refund) and
 * applied when the payment arrives.
 */
async function applyAdjustment(env: Env, adj: PaddleAdjustment): Promise<string> {
  const txn = adj.transaction_id;
  if (!txn || adj.status !== 'approved') return 'pending';
  const known = await env.DB.prepare(`SELECT id FROM orders WHERE paddle_txn_id = ?1`).bind(txn).first<{ id: string }>();
  const t = now();
  const fullRefund = adj.action === 'refund' && adj.type !== 'partial';
  if (!known) return fullRefund || adj.action === 'chargeback' ? 'early_refund' : 'ignored';
  const setWord = (hidden: number) =>
    env.DB.prepare(`UPDATE words SET hidden = ?2 WHERE order_id = ?1`).bind(known.id, hidden);
  if (fullRefund) {
    await env.DB.batch([
      env.DB.prepare(`UPDATE orders SET refunded_at = COALESCE(refunded_at, ?2), money_state = 'refunded' WHERE id = ?1`).bind(known.id, t),
      setWord(1),
    ]);
    return 'refunded';
  }
  if (adj.action === 'refund') {
    await env.DB.prepare(`UPDATE orders SET money_state = 'partially_refunded' WHERE id = ?1 AND money_state IS NULL`).bind(known.id).run();
    return 'partially_refunded';
  }
  if (adj.action === 'chargeback') {
    await env.DB.batch([
      env.DB.prepare(`UPDATE orders SET refunded_at = COALESCE(refunded_at, ?2), money_state = 'disputed' WHERE id = ?1`).bind(known.id, t),
      setWord(1),
    ]);
    return 'disputed';
  }
  if (adj.action === 'chargeback_reverse') {
    // The money came back to us: the word returns, unless it was also refunded.
    const r = await env.DB.prepare(`UPDATE orders SET refunded_at = NULL, money_state = NULL WHERE id = ?1 AND money_state = 'disputed'`).bind(known.id).run();
    if (r.meta.changes) await setWord(0).run();
    return 'dispute_reversed';
  }
  return 'ignored';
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

export type PaddleAdjustment = { action?: string; status?: string; transaction_id?: string; type?: string };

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

// ───────────── reconciliation ─────────────
/**
 * Hourly safety net for missed webhooks: asks Paddle for recent paid transactions and applies any
 * that belong to an order still waiting. Read-only on Paddle's side. Needs PADDLE_API_KEY (a Secret
 * with permission to read transactions); without it this does nothing.
 */
export async function reconcile(env: Env, fetcher: typeof fetch = fetch) {
  if (!env.PADDLE_API_KEY) return { skipped: 'no_api_key' as const };
  const waiting = await env.DB.prepare(
    `SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM orders WHERE status IN ('created', 'failed') AND paddle_txn_id IS NULL
       AND created_at BETWEEN ?1 AND ?2`
  ).bind(new Date(Date.now() - 3 * 86400_000).toISOString(), new Date(Date.now() - 10 * 60_000).toISOString()).first<{ n: number; oldest: string }>();
  if (!waiting?.n) return { completed: 0, checked: 0 };
  const base = env.PADDLE_ENV === 'production' ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com';
  const q = new URLSearchParams({ status: 'completed,paid', 'created_at[GTE]': waiting.oldest, per_page: '100', order_by: 'created_at[ASC]' });
  let url: string | null = `${base}/transactions?${q}`, completed = 0, checked = 0, pages = 0;
  while (url && pages++ < 5) {
    const r: Response = await fetcher(url, { headers: { authorization: `Bearer ${env.PADDLE_API_KEY}`, 'paddle-version': '1' } });
    if (!r.ok) { console.error('paddle reconcile', r.status); break; }
    const body = (await r.json()) as { data?: PaddleTxn[]; meta?: { pagination?: { has_more?: boolean; next?: string } } };
    for (const txn of body.data ?? []) {
      checked++;
      const orderId = txn.custom_data?.order_id;
      if (!orderId) continue;
      const pending = await env.DB.prepare(`SELECT 1 FROM orders WHERE id = ?1 AND status <> 'completed'`).bind(orderId).first();
      if (!pending) continue;
      const out = await handlePaddleEvent(env, { event_id: `reconcile_${txn.id}`, event_type: 'transaction.completed', occurred_at: now(), data: txn });
      if ('result' in out && out.result === 'completed') completed++;
    }
    url = body.meta?.pagination?.has_more ? body.meta.pagination.next ?? null : null;
  }
  return { completed, checked };
}
