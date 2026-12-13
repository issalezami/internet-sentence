// Checkout routes and the Paddle webhook.
import { forgetChunk, overviewMemo, refreshCaches, totalWords } from '../cache';
import { MAX_ORDERS_PER_10_MIN, visitorCountry } from '../config';
import type { Env } from '../env';
import { HttpError, json, now, randomId, sha256 } from '../http';
import { parseWordInput } from '../moderation';
import { REF_SQL, parseRef } from '../partners';
import { finalizeOrder, priceFor, txnMatchesOrder, verifyPaddle } from '../payments';
import type { PaddleAdjustment, PaddleTxn } from '../payments';

export async function paymentRoutes(req: Request, env: Env, url: URL, path: string, method: string): Promise<Response | null> {
  // Checkout step 1: save a pending order; the browser then opens Paddle with that order id.
  if (method === 'POST' && path === '/orders') {
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) throw new HttpError(403, 'bad_origin');
    const raw = await req.json().catch(() => null);
    const input = parseWordInput({ ...((raw as object | null) ?? {}), country: visitorCountry(req) });
    const priceId = priceFor(env, input.tier);
    if (!priceId || !env.PADDLE_CLIENT_TOKEN) throw new HttpError(503, 'payments_not_configured');

    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    const ipHash = (await sha256(`${env.IP_SALT ?? ''}:${ip}`)).slice(0, 32);
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM orders WHERE ip_hash = ?1 AND created_at >= ?2`).bind(ipHash, since).first<{ n: number }>();
    if ((recent?.n ?? 0) >= MAX_ORDERS_PER_10_MIN) throw new HttpError(429, 'too_many_requests');

    const id = randomId();
    await env.DB.prepare(
      `INSERT INTO orders (id, word, tier, handle, country, lang, ip_hash, created_at, ref) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ${REF_SQL('?9')})`
    ).bind(id, input.word, input.tier, input.handle, input.country, input.lang, ipHash, now(), parseRef((raw as Record<string, unknown> | null)?.ref)).run();
    return json({ orderId: id, priceId });
  }

  // Checkout step 2: the browser polls this until Paddle's webhook has turned the order into a word.
  const status = /^\/orders\/([0-9a-f]{32})$/.exec(path);
  if (method === 'GET' && status) {
    const order = await env.DB.prepare(`SELECT id, word, tier, status, country FROM orders WHERE id = ?1`).bind(status[1]).first<{ id: string; word: string; tier: number; status: string; country: string }>();
    if (!order) throw new HttpError(404, 'order_not_found');
    if (order.status !== 'completed') return json({ status: order.status }, 202);
    const w = await env.DB.prepare(`SELECT number FROM words WHERE order_id = ?1`).bind(order.id).first<{ number: number }>();
    return json({ status: 'completed', number: w?.number, total: await totalWords(env), word: order.word, tier: order.tier, country: order.country });
  }

  // Paddle → us. Signed; the order is only completed if the price matches its tier.
  if (method === 'POST' && path === '/paddle/webhook') {
    const raw = await req.text();
    if (!(await verifyPaddle(env, req.headers.get('paddle-signature'), raw))) throw new HttpError(401, 'invalid_signature');
    const event = JSON.parse(raw) as { event_type?: string; data?: PaddleTxn & PaddleAdjustment };

    // Refund approved → the word leaves the sentence (its number is retired, never reused).
    if (event.event_type === 'adjustment.created' || event.event_type === 'adjustment.updated') {
      const adj = event.data as PaddleAdjustment;
      if ((adj.action === 'refund' || adj.action === 'chargeback') && adj.status === 'approved' && adj.transaction_id) {
        await env.DB.prepare(`UPDATE orders SET refunded_at = ?2 WHERE paddle_txn_id = ?1 AND refunded_at IS NULL`).bind(adj.transaction_id, new Date().toISOString()).run();
        const gone = await env.DB.prepare(`UPDATE words SET hidden = 1 WHERE order_id = (SELECT id FROM orders WHERE paddle_txn_id = ?1) RETURNING number`).bind(adj.transaction_id).first<{ number: number }>();
        await refreshCaches(env);
        if (gone) { await forgetChunk(env, gone.number); overviewMemo.clear(); }
        return json({ ok: true, removed: adj.transaction_id });
      }
      return json({ ignored: 'adjustment' });
    }

    if (event.event_type !== 'transaction.completed' && event.event_type !== 'transaction.paid') return json({ ignored: event.event_type });
    const txn = event.data!;
    const orderId = txn.custom_data?.order_id;
    if (!orderId) return json({ ignored: 'no_order' });
    const order = await env.DB.prepare(`SELECT id, tier, status FROM orders WHERE id = ?1`).bind(orderId).first<{ id: string; tier: number; status: string }>();
    if (!order) return json({ ignored: 'unknown_order' });
    if (!txnMatchesOrder(env, txn, order)) {
      console.error('paddle mismatch', { orderId, txn: txn.id });
      await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE id = ?1 AND status = 'created'`).bind(orderId).run();
      return json({ ignored: 'mismatch' });
    }
    const w = await finalizeOrder(env, order.id, txn.id);
    return json({ ok: true, number: w?.number });
  }
  return null;
}
