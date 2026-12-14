// Creem: checkout sessions, signed webhooks, refunds and disputes, turning a paid order into a word.
import { refreshCaches } from './cache';
import type { Env } from './env';
import { hmac, now, safeEqual } from './http';
import { NEXT_GOLD, NEXT_PLAIN } from './numbering';

/** The Creem product of a paid tier ($5 big, $10 gold). */
export function productFor(env: Env, tier: number): string | undefined {
  return ({ 5: env.CREEM_PRODUCT_5, 10: env.CREEM_PRODUCT_10 } as Record<number, string | undefined>)[tier];
}
/** A creem_test_ key talks to Creem's test mode; any other key is live. */
export const creemIsTest = (env: Env) => !env.CREEM_API_KEY || env.CREEM_API_KEY.startsWith('creem_test_');
const creemBase = (env: Env) => (creemIsTest(env) ? 'https://test-api.creem.io' : 'https://api.creem.io');
export const paymentsReady = (env: Env) => !!(env.CREEM_API_KEY && env.CREEM_PRODUCT_5 && env.CREEM_PRODUCT_10);

/** Opens a Creem checkout for one order. The order id travels as request_id and in metadata. */
export async function createCheckout(env: Env, order: { id: string; tier: number }, site: string, fetcher: typeof fetch = fetch) {
  const r = await fetcher(`${creemBase(env)}/v1/checkouts`, {
    method: 'POST',
    headers: { 'x-api-key': env.CREEM_API_KEY!, 'content-type': 'application/json' },
    body: JSON.stringify({
      product_id: productFor(env, order.tier),
      request_id: order.id,
      units: 1,
      success_url: `${site}/?paid=${order.id}`,
      metadata: { order_id: order.id },
    }),
  });
  if (!r.ok) { console.error('creem checkout', r.status, (await r.text().catch(() => '')).slice(0, 300)); return null; }
  const c = (await r.json()) as { id?: string; checkout_url?: string };
  if (!c.id || !c.checkout_url || !/^https:\/\/[a-z0-9.-]*creem\.io\//.test(c.checkout_url)) return null;
  await env.DB.prepare(`UPDATE orders SET pay_checkout_id = ?2 WHERE id = ?1`).bind(order.id, c.id).run();
  return { id: c.id, url: c.checkout_url };
}

// ───────────── the sentence ─────────────
/**
 * Turns a paid order into a word, in one transaction. Idempotent: a repeated webhook returns the same number.
 * If a refund for this payment arrived first, the word is written hidden and the order marked refunded.
 */
export async function finalizeOrder(env: Env, orderId: string, txnId: string) {
  const t = now();
  const early = `EXISTS (SELECT 1 FROM payment_events WHERE txn_id = ?2 AND result = 'early_refund')`;
  await env.DB.batch([
    env.DB.prepare(`UPDATE orders SET status = 'completed', pay_txn_id = ?2, completed_at = ?3,
        money_state = CASE WHEN ${early} THEN 'refunded' ELSE money_state END,
        refunded_at = CASE WHEN ${early} THEN ?3 ELSE refunded_at END
      WHERE id = ?1 AND status <> 'completed'`).bind(orderId, txnId, t),
    env.DB.prepare(
      `INSERT OR IGNORE INTO words (number, order_id, word, tier, handle, country, lang, created_at, ref, hidden)
       SELECT CASE WHEN tier = 10 THEN ${NEXT_GOLD} ELSE ${NEXT_PLAIN} END, id, word, tier, handle, country, lang, ?3, ref,
              CASE WHEN ${early} THEN 1 ELSE 0 END
       FROM orders WHERE id = ?1 AND pay_txn_id = ?2 AND NOT EXISTS (SELECT 1 FROM words WHERE order_id = ?1)`
    ).bind(orderId, txnId, t),
  ]);
  await refreshCaches(env);
  return env.DB.prepare(`SELECT number FROM words WHERE order_id = ?1`).bind(orderId).first<{ number: number }>();
}

// ───────────── Creem webhooks ─────────────
type Ref = string | { id?: string } | null | undefined;
const idOf = (x: Ref) => (typeof x === 'string' ? x : x?.id) ?? null;

export type CreemOrder = { id?: string; status?: string; amount?: number; amount_paid?: number; currency?: string };
export type CreemCheckout = {
  id?: string; mode?: string; status?: string; request_id?: string | null; units?: number;
  metadata?: { order_id?: string } | null; product?: Ref; order?: CreemOrder | null;
};
export type CreemRefund = {
  id?: string; status?: string; refund_amount?: number; mode?: string;
  order?: CreemOrder | null; checkout?: CreemCheckout | string | null; transaction?: { amount_paid?: number; amount?: number } | null;
};
export type CreemEvent = { id?: string; eventType?: string; created_at?: number; object?: CreemCheckout & CreemRefund };

const orderIdFrom = (c: CreemCheckout | string | null | undefined) =>
  c && typeof c === 'object' ? (c.request_id || c.metadata?.order_id || null) : null;

/** Creem signs the raw body: creem-signature = hex HMAC-SHA256(webhook secret, body). */
export async function verifyCreem(env: Env, header: string | null, body: string) {
  if (!env.CREEM_WEBHOOK_SECRET || !header) return false;
  return safeEqual(await hmac(env.CREEM_WEBHOOK_SECRET, body), header.trim().toLowerCase());
}

/** A checkout only counts if it paid once for the exact product of the order's tier, in the right mode. */
export function checkoutMatchesOrder(env: Env, c: CreemCheckout, order: { tier: number }) {
  const paid = ['paid', 'completed'].includes(String(c.order?.status ?? ''));
  const testEvent = c.mode === 'test' || c.mode === 'sandbox';
  return paid && !!c.order?.id && (c.units ?? 1) === 1 && idOf(c.product) === productFor(env, order.tier) && testEvent === creemIsTest(env);
}

/**
 * One webhook from Creem: logged once by its event id, then applied. Every step is idempotent, so two
 * deliveries of the same event racing each other still end in the same state.
 */
export async function handleCreemEvent(env: Env, event: CreemEvent) {
  const eventId = typeof event.id === 'string' ? event.id.slice(0, 80) : null;
  const type = String(event.eventType ?? '').slice(0, 60);
  if (eventId && (await env.DB.prepare(`SELECT 1 FROM payment_events WHERE event_id = ?1`).bind(eventId).first())) {
    return { duplicate: true };
  }
  const occurred = typeof event.created_at === 'number' ? new Date(event.created_at).toISOString() : null;
  const log = (result: string, txnId: string | null, orderId: string | null) =>
    eventId ? env.DB.prepare(`INSERT OR IGNORE INTO payment_events (event_id, event_type, txn_id, order_id, occurred_at, received_at, result)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`).bind(eventId, type, txnId, orderId, occurred, now(), result).run() : null;
  const obj = event.object ?? {};

  if (type === 'refund.created' || type === 'dispute.created') {
    const txn = obj.order?.id ?? null;
    const result = await applyMoneyBack(env, type, obj as CreemRefund);
    const order = txn ? await env.DB.prepare(`SELECT id FROM orders WHERE pay_txn_id = ?1`).bind(txn).first<{ id: string }>() : null;
    await log(result, txn, order?.id ?? orderIdFrom(obj.checkout));
    await refreshCaches(env);
    return { ok: true, result };
  }

  if (type !== 'checkout.completed') { await log('ignored', null, null); return { ignored: type }; }
  const c = obj as CreemCheckout;
  const txn = c.order?.id ?? null;
  const orderId = orderIdFrom(c);
  if (!orderId || !/^[0-9a-f]{32}$/.test(orderId)) { await log('no_order', txn, null); return { ignored: 'no_order' }; }
  const order = await env.DB.prepare(`SELECT id, tier, status, pay_txn_id FROM orders WHERE id = ?1`).bind(orderId)
    .first<{ id: string; tier: number; status: string; pay_txn_id: string | null }>();
  if (!order) { await log('unknown_order', txn, orderId); return { ignored: 'unknown_order' }; }
  if (!txn || !checkoutMatchesOrder(env, c, order)) {
    console.error('creem mismatch', { orderId, txn });
    await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE id = ?1 AND status = 'created'`).bind(orderId).run();
    await log('mismatch', txn, orderId);
    return { ignored: 'mismatch' };
  }
  // The order already became a word with another payment: this one is money to give back.
  if (order.status === 'completed' && order.pay_txn_id && order.pay_txn_id !== txn) {
    console.error('second payment for one order', { orderId, txn });
    await log('duplicate_payment', txn, orderId);
    return { ok: true, result: 'duplicate_payment' };
  }
  const w = await finalizeOrder(env, order.id, txn);
  await log('completed', txn, orderId);
  return { ok: true, number: w?.number, result: 'completed' };
}

/**
 * Refunds and disputes. A full refund or a dispute takes the word out of the sentence (its number is
 * never reused); a partial refund keeps it. Money back for a payment we have not seen yet is remembered
 * (early_refund) and applied when the payment arrives.
 */
async function applyMoneyBack(env: Env, type: string, r: CreemRefund): Promise<string> {
  const txn = r.order?.id;
  if (!txn) return 'ignored';
  const dispute = type === 'dispute.created';
  if (!dispute && r.status && r.status !== 'succeeded') return 'pending';
  const paid = r.order?.amount_paid ?? r.transaction?.amount_paid ?? r.order?.amount ?? r.transaction?.amount;
  const full = dispute || typeof r.refund_amount !== 'number' || typeof paid !== 'number' || r.refund_amount >= paid;
  const known = await env.DB.prepare(`SELECT id FROM orders WHERE pay_txn_id = ?1`).bind(txn).first<{ id: string }>();
  if (!known) return full ? 'early_refund' : 'ignored';
  const t = now();
  if (!full) {
    await env.DB.prepare(`UPDATE orders SET money_state = 'partially_refunded' WHERE id = ?1 AND money_state IS NULL`).bind(known.id).run();
    return 'partially_refunded';
  }
  const state = dispute ? 'disputed' : 'refunded';
  await env.DB.batch([
    env.DB.prepare(`UPDATE orders SET refunded_at = COALESCE(refunded_at, ?2), money_state = ?3 WHERE id = ?1`).bind(known.id, t, state),
    env.DB.prepare(`UPDATE words SET hidden = 1 WHERE order_id = ?1`).bind(known.id),
  ]);
  return state;
}

// ───────────── reconciliation ─────────────
/**
 * Hourly safety net for missed webhooks: asks Creem about the checkouts of orders still waiting
 * (10 minutes to 3 days old) and applies any that were paid. Read-only on Creem's side.
 */
export async function reconcile(env: Env, fetcher: typeof fetch = fetch) {
  if (!env.CREEM_API_KEY) return { skipped: 'no_api_key' as const };
  const rows = (await env.DB.prepare(
    `SELECT id, pay_checkout_id AS checkout FROM orders WHERE status IN ('created', 'failed') AND pay_txn_id IS NULL
       AND pay_checkout_id IS NOT NULL AND created_at BETWEEN ?1 AND ?2 ORDER BY created_at LIMIT 50`
  ).bind(new Date(Date.now() - 3 * 86400_000).toISOString(), new Date(Date.now() - 10 * 60_000).toISOString()).all<{ id: string; checkout: string }>()).results;
  let completed = 0, checked = 0;
  for (const row of rows) {
    const r = await fetcher(`${creemBase(env)}/v1/checkouts?checkout_id=${encodeURIComponent(row.checkout)}`, { headers: { 'x-api-key': env.CREEM_API_KEY } });
    if (!r.ok) { console.error('creem reconcile', r.status); if (r.status === 401 || r.status === 403) break; continue; }
    checked++;
    const c = (await r.json()) as CreemCheckout;
    if (c.status !== 'completed' || !c.order?.id) continue;
    const out = await handleCreemEvent(env, { id: `reconcile_${c.order.id}`, eventType: 'checkout.completed', created_at: Date.now(), object: c });
    if ('result' in out && out.result === 'completed') completed++;
  }
  return { completed, checked };
}
