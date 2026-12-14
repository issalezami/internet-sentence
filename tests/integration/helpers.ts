// Shared helpers for integration tests: talk to the Worker the way a browser would.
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

/** One free word from a new browser (its own device and network). */
export async function freeWord(word: string, country = 'OM') {
  const b = await browser(undefined, country);
  const r = await b.post('/api/free', { word });
  if (r.status !== 200) throw new Error(`free word ${word}: ${r.status} ${await r.text()}`);
  return (await r.json()) as { number: number; tier: number; total: number };
}

/** One gold word through a new partner's gift link. */
export async function giftWord(word = 'gold') {
  const slug = 'p' + Math.random().toString(36).slice(2, 10);
  const made = await json(api.post('/api/admin/partners', { name: 'Star', slug }, ADMIN));
  const b = await browser();
  const r = await b.post('/api/invite/redeem', { code: made.invite.code, word });
  if (r.status !== 200) throw new Error(`gift word ${word}: ${r.status}`);
  return (await r.json()) as { number: number; tier: number };
}

export async function sql<T = any>(q: string, ...args: unknown[]): Promise<T[]> {
  return (await env.DB.prepare(q).bind(...args).all<T>()).results;
}

/** Start the sentence from a known state: remove every word, old order and claim, set the next number. */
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
