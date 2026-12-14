// Shared helpers for integration tests: talk to the Worker the way a browser and Creem would.
import { SELF, env } from 'cloudflare:test';

export const SITE = 'https://theinternetsentence.xyz';
export const ADMIN = { authorization: 'Bearer test-admin-password' };

/** A browser with its own device cookie (from /api/config) and network address. */
export async function browser(ip = '203.0.113.' + Math.floor(Math.random() * 200 + 1), country = 'OM') {
  const r = await SELF.fetch(`${SITE}/api/config`, { headers: { 'cf-connecting-ip': ip }, cf: { country } } as RequestInit);
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  const headers = { cookie, origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': ip };
  return {
    cookie, ip,
    get: (path: string) => SELF.fetch(SITE + path, { headers, cf: { country } } as RequestInit),
    post: (path: string, body: unknown) => SELF.fetch(SITE + path, { method: 'POST', headers, body: JSON.stringify(body), cf: { country } } as RequestInit),
  };
}

export const api = {
  get: (path: string, headers: Record<string, string> = {}) => SELF.fetch(SITE + path, { headers, redirect: 'manual' }),
  post: (path: string, body: unknown, headers: Record<string, string> = {}) =>
    SELF.fetch(SITE + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, ...headers }, body: JSON.stringify(body) }),
};

export async function json<T = any>(r: Response | Promise<Response>): Promise<T> { return (await (await r).json()) as T; }

/** Sign a webhook body the way Creem does: creem-signature = hex HMAC-SHA256(secret, body). */
export async function signCreem(body: string, secret = env.CREEM_WEBHOOK_SECRET) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function creemEvent(event: Record<string, unknown>) {
  const body = JSON.stringify(event);
  return SELF.fetch(`${SITE}/api/creem/webhook`, { method: 'POST', headers: { 'creem-signature': await signCreem(body), 'content-type': 'application/json' }, body });
}

let evSeq = 0;
const evId = () => `evt_${++evSeq}_${Math.random().toString(36).slice(2)}`;
/** checkout.completed for an order, paid for the given product (shaped like Creem's payload). */
export function checkoutEvent(orderId: string, creemOrderId: string, productId: string, extra: Record<string, unknown> = {}) {
  return {
    id: evId(), eventType: 'checkout.completed', created_at: Date.now(),
    object: {
      id: 'ch_' + orderId, object: 'checkout', mode: 'test', status: 'completed', request_id: orderId, units: 1,
      metadata: { order_id: orderId },
      product: { id: productId, price: productId.endsWith('_10') ? 1000 : 500, currency: 'USD' },
      order: { id: creemOrderId, status: 'paid', amount: 500, amount_paid: 500, currency: 'USD', transaction: 'tran_' + creemOrderId },
      customer: { id: 'cust_1', email: 'buyer@example.test' },
      ...extra,
    },
  };
}

/** refund.created (or dispute.created) for a Creem order. */
export function moneyBackEvent(creemOrderId: string, type: 'refund.created' | 'dispute.created' = 'refund.created', extra: Record<string, unknown> = {}) {
  return {
    id: evId(), eventType: type, created_at: Date.now(),
    object: { id: 'ref_' + Math.random().toString(36).slice(2), status: 'succeeded', refund_amount: 500, refund_currency: 'USD',
      order: { id: creemOrderId, amount: 500, amount_paid: 500 }, ...extra },
  };
}

export async function sql<T = any>(q: string, ...args: unknown[]): Promise<T[]> {
  return (await env.DB.prepare(q).bind(...args).all<T>()).results;
}

/** Start the sentence from a known state: remove every word, order and claim, set the next number. */
export async function resetSentence(seq = 0) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM words'), env.DB.prepare('DELETE FROM orders'), env.DB.prepare('DELETE FROM free_claims'),
    env.DB.prepare('DELETE FROM country_counts'),
    env.DB.prepare(`UPDATE sqlite_sequence SET seq = ?1 WHERE name = 'words'`).bind(seq),
  ]);
  await env.CACHE.delete('stats');
}

/** Insert words directly (as if written earlier), numbers 1..n unless given. */
export async function seedWords(rows: { number: number; word?: string; tier?: number; country?: string; hidden?: number }[]) {
  for (const r of rows) {
    await env.DB.prepare(`INSERT INTO words (number, order_id, word, tier, handle, country, lang, hidden, created_at) VALUES (?1, ?2, ?3, ?4, NULL, ?5, 'en', ?6, ?7)`)
      .bind(r.number, `seed_${r.number}`, r.word ?? `w${r.number}`, r.tier ?? 0, r.country ?? 'OM', r.hidden ?? 0, new Date().toISOString()).run();
  }
  await env.CACHE.delete('stats');
}
