// Checkout routes and the Paddle webhook.
import { refreshCaches, totalWords } from '../cache';
import { MAX_ORDERS_PER_10_MIN, visitorCountry } from '../config';
import type { Env } from '../env';
import { HttpError, json, now, randomId, sha256 } from '../http';
import { parseWordInput } from '../moderation';
import { REF_SQL, parseRef } from '../partners';
import { handlePaddleEvent, priceFor, verifyPaddle } from '../payments';
import { limit } from '../security';

export async function paymentRoutes(req: Request, env: Env, url: URL, path: string, method: string): Promise<Response | null> {
  // Checkout step 1: save a pending order; the browser then opens Paddle with that order id.
  if (method === 'POST' && path === '/orders') {
    await limit(env.RL_WRITE, `orders:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`);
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

    // The page sends one key per draft: a double click, a second tab or a reload reuses the same order.
    const rawKey = (raw as Record<string, unknown> | null)?.checkoutKey;
    const key = typeof rawKey === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(rawKey) ? rawKey : null;
    if (key) {
      const same = await env.DB.prepare(`SELECT id, word, tier, status FROM orders WHERE checkout_key = ?1`).bind(key).first<{ id: string; word: string; tier: number; status: string }>();
      if (same) {
        if (same.word === input.word && same.tier === input.tier && same.status !== 'failed') return json({ orderId: same.id, priceId, reused: true });
        throw new HttpError(409, 'checkout_key_used');
      }
    }
    const id = randomId();
    await env.DB.prepare(
      `INSERT INTO orders (id, word, tier, handle, country, lang, ip_hash, created_at, ref, checkout_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ${REF_SQL('?9')}, ?10)`
    ).bind(id, input.word, input.tier, input.handle, input.country, input.lang, ipHash, now(), parseRef((raw as Record<string, unknown> | null)?.ref), key).run();
    return json({ orderId: id, priceId });
  }

  // Checkout step 2: the browser polls this until Paddle's webhook has turned the order into a word.
  const status = /^\/orders\/([0-9a-f]{32})$/.exec(path);
  if (method === 'GET' && status) {
    const order = await env.DB.prepare(`SELECT id, word, tier, status, country, created_at, money_state FROM orders WHERE id = ?1`).bind(status[1])
      .first<{ id: string; word: string; tier: number; status: string; country: string; created_at: string; money_state: string | null }>();
    if (!order) throw new HttpError(404, 'order_not_found');
    // state: what the page shows. pending → completed | failed | stuck (no payment news after 30 min),
    // and after payment: refunded | partially_refunded | disputed. `status` stays for pages on the old script.
    if (order.status !== 'completed') {
      const stuck = order.status === 'created' && Date.now() - Date.parse(order.created_at) > 30 * 60_000;
      return json({ status: order.status, state: order.status === 'failed' ? 'failed' : stuck ? 'stuck' : 'pending' }, 202);
    }
    const w = await env.DB.prepare(`SELECT number, hidden FROM words WHERE order_id = ?1`).bind(order.id).first<{ number: number; hidden: number }>();
    const state = order.money_state ?? 'completed';
    return json({ status: 'completed', state, number: w?.number, visible: w ? !w.hidden : false, total: await totalWords(env), word: order.word, tier: order.tier, country: order.country });
  }

  // Paddle → us. Signed; the order is only completed if the price matches its tier.
  if (method === 'POST' && path === '/paddle/webhook') {
    const raw = await req.text();
    if (!(await verifyPaddle(env, req.headers.get('paddle-signature'), raw))) throw new HttpError(401, 'invalid_signature');
    let event: unknown;
    try { event = JSON.parse(raw); } catch { throw new HttpError(400, 'bad_json'); }
    return json(await handlePaddleEvent(env, event as Parameters<typeof handlePaddleEvent>[1]));
  }
  return null;
}
