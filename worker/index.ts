// The Internet Sentence — one Cloudflare Worker serves the site (./public) and the API (/api/*).
// Database: D1 (sentence-db). Cache: KV (sentence-cache). Payments: Paddle Billing.

export interface Env {
  DB: D1Database;
  CACHE: KVNamespace;
  ASSETS: Fetcher;
  SITE_URL: string;
  CONTACT_EMAIL?: string; // Text variable: shown on the site and the legal pages
  // Text variables (Cloudflare → Settings → Variables). Public: they reach the browser.
  PADDLE_ENV?: string; // "sandbox" | "production"
  PADDLE_CLIENT_TOKEN?: string;
  PADDLE_PRICE_2?: string;
  PADDLE_PRICE_5?: string;
  PADDLE_PRICE_10?: string;
  // Secrets (Cloudflare → Settings → Variables → type Secret).
  PADDLE_WEBHOOK_SECRET?: string;
  ADMIN_TOKEN?: string;
  IP_SALT?: string;
}

// Tier = the price in US dollars. The cheapest word is $2 so Paddle's fixed 50¢ fee does not eat half of it.
const TIERS: Record<number, { cents: number }> = { 2: { cents: 200 }, 5: { cents: 500 }, 10: { cents: 1000 } };
const MAX_ORDERS_PER_10_MIN = 20;
const REGIONS = new Set(
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ')
);
const LANGS = new Set('en ar es fr pt de it ru uk pl nl tr fa ur hi bn id ms fil vi th zh ja ko sw'.split(' '));
const WORD_COLS = 'number, word, tier, handle, country';

// ───────────── helpers ─────────────
class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}
const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const now = () => new Date().toISOString();
const randomId = () => hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
function safeEqual(a: string, b: string) {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ───────────── word rules ─────────────
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const visibleLength = (s: string) => [...segmenter.segment(s)].length;

/**
 * Content policy for one word. Runs before any checkout opens.
 * TODO(Issa): your policy — blocked words in each language, emoji yes/no, digits yes/no.
 * The fallback blocks links and @mentions so nobody can advertise in the sentence.
 */
function isWordAllowed(word: string): boolean {
  const lower = word.toLocaleLowerCase();
  if (/https?:|www\.|\.(com|net|org|io|xyz|me|ly)\b|@/.test(lower)) return false;
  return true;
}

type WordInput = { word: string; tier: number; handle: string | null; country: string; lang: string };

function parseWordInput(raw: unknown): WordInput {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'bad_request');
  const r = raw as Record<string, unknown>;
  const word = typeof r.word === 'string' ? r.word.normalize('NFC').trim() : '';
  if (!word) throw new HttpError(400, 'word_required');
  if (/\s/u.test(word)) throw new HttpError(400, 'one_word_only');
  if (visibleLength(word) > 20) throw new HttpError(400, 'word_too_long');
  if (/[\p{Cc}\p{Cf}]/u.test(word.replace(/‍/g, ''))) throw new HttpError(400, 'invalid_characters');
  if (!isWordAllowed(word)) throw new HttpError(400, 'word_not_allowed');
  const tier = Number(r.tier);
  if (!TIERS[tier]) throw new HttpError(400, 'bad_tier');
  const country = typeof r.country === 'string' ? r.country.toUpperCase() : '';
  if (!REGIONS.has(country)) throw new HttpError(400, 'bad_country');
  const lang = typeof r.lang === 'string' && LANGS.has(r.lang) ? r.lang : 'en';
  let handle: string | null = null;
  if (typeof r.handle === 'string' && r.handle.trim()) {
    handle = r.handle.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) throw new HttpError(400, 'bad_handle');
  }
  return { word, tier, handle, country, lang };
}

function priceFor(env: Env, tier: number): string | undefined {
  return ({ 2: env.PADDLE_PRICE_2, 5: env.PADDLE_PRICE_5, 10: env.PADDLE_PRICE_10 } as Record<number, string | undefined>)[tier];
}

// ───────────── the sentence ─────────────
/** Turns a paid order into a word. Idempotent: a repeated webhook returns the same number. */
async function finalizeOrder(env: Env, orderId: string, txnId: string) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE orders SET status = 'completed', paddle_txn_id = ?2, completed_at = ?3 WHERE id = ?1 AND status <> 'completed'`).bind(orderId, txnId, t),
    env.DB.prepare(
      `INSERT OR IGNORE INTO words (order_id, word, tier, handle, country, lang, created_at)
       SELECT id, word, tier, handle, country, lang, ?2 FROM orders WHERE id = ?1`
    ).bind(orderId, t),
  ]);
  await Promise.all([env.CACHE.delete('stats'), env.CACHE.delete('recent')]);
  return env.DB.prepare(`SELECT number FROM words WHERE order_id = ?1`).bind(orderId).first<{ number: number }>();
}

async function totalWords(env: Env) {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM words WHERE hidden = 0`).first<{ n: number }>();
  return r?.n ?? 0;
}

async function stats(env: Env) {
  const cached = await env.CACHE.get('stats', 'json');
  if (cached) return cached;
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const [totals, top, gold] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total_words, COUNT(DISTINCT country) AS countries, COALESCE(SUM(CASE WHEN order_id <> 'founder' THEN tier ELSE 0 END), 0) AS raised_usd,
                    SUM(CASE WHEN order_id <> 'founder' THEN 1 ELSE 0 END) AS paid_words,
                    SUM(CASE WHEN tier = 10 THEN 1 ELSE 0 END) AS gold_words FROM words WHERE hidden = 0`),
    env.DB.prepare(`SELECT country, COUNT(*) AS words FROM words WHERE hidden = 0 GROUP BY country ORDER BY words DESC LIMIT 6`),
    env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 AND tier = 10 AND created_at >= ?1 ORDER BY number DESC LIMIT 4`).bind(startOfDay.toISOString()),
  ]);
  const out = { ...(totals.results[0] as object), topCountries: top.results, goldToday: gold.results };
  await env.CACHE.put('stats', JSON.stringify(out), { expirationTtl: 300 });
  return out;
}

// ───────────── Giving: 50% causes / 45% running the site / 5% founder ─────────────
const SPLIT = { causes: 50, operations: 45, founder: 5 } as const;
const CAUSES = ['water', 'disaster', 'health', 'hunger', 'education', 'refugees'] as const;
const PADDLE_FEE = { rate: 0.05, fixedCents: 50 }; // Paddle's published fee per payment

/** Public numbers for /transparency. Net is an estimate until Paddle's payout reports are in. */
async function giving(env: Env) {
  const s = (await stats(env)) as { raised_usd: number; paid_words: number };
  const grossCents = (s.raised_usd || 0) * 100;
  const netCents = Math.max(0, Math.round(grossCents * (1 - PADDLE_FEE.rate)) - PADDLE_FEE.fixedCents * (s.paid_words || 0));
  const { results } = await env.DB.prepare(
    `SELECT donated_at, cause, org, amount_cents, receipt_url FROM donations ORDER BY donated_at DESC, id DESC LIMIT 500`,
  ).all<{ amount_cents: number }>();
  const donatedCents = results.reduce((sum, d) => sum + d.amount_cents, 0);
  return {
    split: SPLIT,
    grossCents,
    netCentsEstimate: netCents,
    causesShareCents: Math.floor((netCents * SPLIT.causes) / 100),
    donatedCents,
    donations: results,
  };
}

// ───────────── Paddle ─────────────
/** Paddle-Signature: "ts=…;h1=…", where h1 = HMAC-SHA256(secret, `${ts}:${rawBody}`). */
async function verifyPaddle(env: Env, header: string | null, body: string) {
  if (!env.PADDLE_WEBHOOK_SECRET || !header) return false;
  const parts = Object.fromEntries(header.split(';').map((p) => p.split('=') as [string, string]));
  if (!parts.ts || !parts.h1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.ts)) > 300) return false; // replay window: 5 minutes
  return safeEqual(await hmac(env.PADDLE_WEBHOOK_SECRET, `${parts.ts}:${body}`), parts.h1);
}

type PaddleTxn = {
  id: string;
  status: string;
  currency_code?: string;
  custom_data?: { order_id?: string } | null;
  items?: { price?: { id?: string }; quantity?: number }[];
  details?: { totals?: { subtotal?: string; total?: string } };
};

type PaddleAdjustment = { action?: string; status?: string; transaction_id?: string };

/** A transaction only counts if it paid the exact catalog price of the order's tier, once. */
function txnMatchesOrder(env: Env, txn: PaddleTxn, order: { tier: number }) {
  const items = txn.items ?? [];
  return (
    (txn.status === 'completed' || txn.status === 'paid') &&
    items.length === 1 &&
    (items[0].quantity ?? 1) === 1 &&
    items[0].price?.id === priceFor(env, order.tier)
  );
}

// ───────────── routes ─────────────
async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/^\/api/, '');
  const method = req.method;

  if (method === 'GET' && path === '/config') {
    return json({
      paddleEnv: env.PADDLE_ENV === 'production' ? 'production' : 'sandbox',
      paddleToken: env.PADDLE_CLIENT_TOKEN ?? null,
      prices: { 2: env.PADDLE_PRICE_2 ?? null, 5: env.PADDLE_PRICE_5 ?? null, 10: env.PADDLE_PRICE_10 ?? null },
      siteUrl: env.SITE_URL || url.origin,
      contactEmail: env.CONTACT_EMAIL || null,
      country: (req as Request & { cf?: { country?: string } }).cf?.country ?? null,
    });
  }

  if (method === 'GET' && path === '/sentence') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 40, 1), 200);
    const after = Number(url.searchParams.get('after')) || 0;
    if (after) {
      const r = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 AND number > ?1 ORDER BY number ASC LIMIT ?2`).bind(after, limit).all();
      return json({ words: r.results });
    }
    const r = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 ORDER BY number DESC LIMIT ?1`).bind(limit).all();
    return json({ words: r.results.reverse(), total: await totalWords(env) });
  }

  if (method === 'GET' && path === '/stats') return json(await stats(env));

  // Checkout step 1: save a pending order; the browser then opens Paddle with that order id.
  if (method === 'POST' && path === '/orders') {
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) throw new HttpError(403, 'bad_origin');
    const input = parseWordInput(await req.json().catch(() => null));
    const priceId = priceFor(env, input.tier);
    if (!priceId || !env.PADDLE_CLIENT_TOKEN) throw new HttpError(503, 'payments_not_configured');

    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    const ipHash = (await sha256(`${env.IP_SALT ?? ''}:${ip}`)).slice(0, 32);
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM orders WHERE ip_hash = ?1 AND created_at >= ?2`).bind(ipHash, since).first<{ n: number }>();
    if ((recent?.n ?? 0) >= MAX_ORDERS_PER_10_MIN) throw new HttpError(429, 'too_many_requests');

    const id = randomId();
    await env.DB.prepare(
      `INSERT INTO orders (id, word, tier, handle, country, lang, ip_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
    ).bind(id, input.word, input.tier, input.handle, input.country, input.lang, ipHash, now()).run();
    return json({ orderId: id, priceId });
  }

  // Checkout step 2: the browser polls this until Paddle's webhook has turned the order into a word.
  const status = /^\/orders\/([0-9a-f]{32})$/.exec(path);
  if (method === 'GET' && status) {
    const order = await env.DB.prepare(`SELECT id, word, status FROM orders WHERE id = ?1`).bind(status[1]).first<{ id: string; word: string; status: string }>();
    if (!order) throw new HttpError(404, 'order_not_found');
    if (order.status !== 'completed') return json({ status: order.status }, 202);
    const w = await env.DB.prepare(`SELECT number FROM words WHERE order_id = ?1`).bind(order.id).first<{ number: number }>();
    return json({ status: 'completed', number: w?.number, total: await totalWords(env), word: order.word });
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
        await env.DB.prepare(`UPDATE words SET hidden = 1 WHERE order_id = (SELECT id FROM orders WHERE paddle_txn_id = ?1)`).bind(adj.transaction_id).run();
        await Promise.all([env.CACHE.delete('stats'), env.CACHE.delete('recent')]);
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

  if (method === 'GET' && path === '/giving') return json(await giving(env), 200, { 'cache-control': 'public, max-age=60' });

  // Record a donation. curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -d '{"donated_at":"2027-01-05","cause":"water","org":"…","amount_cents":12000,"receipt_url":"https://…"}'
  if (method === 'POST' && path === '/admin/donation') {
    const auth = req.headers.get('authorization') ?? '';
    if (!env.ADMIN_TOKEN || !safeEqual(auth, `Bearer ${env.ADMIN_TOKEN}`)) throw new HttpError(401, 'unauthorized');
    const d = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const ok =
      typeof d.donated_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.donated_at) &&
      typeof d.cause === 'string' && (CAUSES as readonly string[]).includes(d.cause) &&
      typeof d.org === 'string' && d.org.trim().length > 0 && d.org.length <= 120 &&
      Number.isInteger(d.amount_cents) && (d.amount_cents as number) > 0 &&
      typeof d.receipt_url === 'string' && /^https:\/\//.test(d.receipt_url);
    if (!ok) throw new HttpError(400, 'bad_request');
    await env.DB.prepare(`INSERT INTO donations (donated_at, cause, org, amount_cents, receipt_url) VALUES (?1, ?2, ?3, ?4, ?5)`)
      .bind(d.donated_at, d.cause, (d.org as string).trim(), d.amount_cents, d.receipt_url).run();
    return json({ ok: true });
  }

  // Moderation: hide or restore a word. curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -d '{"number":12,"hidden":true}'
  if (method === 'POST' && path === '/admin/hide') {
    const auth = req.headers.get('authorization') ?? '';
    if (!env.ADMIN_TOKEN || !safeEqual(auth, `Bearer ${env.ADMIN_TOKEN}`)) throw new HttpError(401, 'unauthorized');
    const body = (await req.json().catch(() => ({}))) as { number?: number; hidden?: boolean };
    if (!Number.isInteger(body.number)) throw new HttpError(400, 'bad_request');
    await env.DB.prepare(`UPDATE words SET hidden = ?2 WHERE number = ?1`).bind(body.number, body.hidden === false ? 0 : 1).run();
    await Promise.all([env.CACHE.delete('stats'), env.CACHE.delete('recent')]);
    return json({ ok: true });
  }

  throw new HttpError(404, 'not_found');
}

/** /w/123 — the link people share. Social apps read these tags to build the preview card. */
async function sharePage(env: Env, n: number, url: URL): Promise<Response> {
  const w = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE number = ?1 AND hidden = 0`).bind(n).first<{ number: number; word: string }>();
  if (!w) return Response.redirect(new URL('/', url).toString(), 302);
  const site = env.SITE_URL || url.origin;
  const title = escapeHtml(`Word #${w.number.toLocaleString('en-US')}: “${w.word}” — The Internet Sentence`);
  const desc = 'The whole world is writing one sentence. Add your word for $2.';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="description" content="${desc}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="${site}/og.png"><meta property="og:url" content="${site}/w/${w.number}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:image" content="${site}/og.png">
<meta http-equiv="refresh" content="0; url=/?w=${w.number}"></head><body style="background:#16140F;color:#F1EADB;font-family:system-ui">
<p><a href="/?w=${w.number}" style="color:#F2C14E">${title}</a></p></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, url);
      const share = /^\/w\/(\d{1,12})$/.exec(url.pathname);
      if (share) return await sharePage(env, Number(share[1]), url);
      return env.ASSETS.fetch(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'server' }, 500);
    }
  },

  // Every hour: unpaid orders older than a day are marked failed (keeps the table small and the rate limit fair).
  async scheduled(_c: ScheduledController, env: Env) {
    const cutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
    await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE status = 'created' AND created_at < ?1`).bind(cutoff).run();
  },
} satisfies ExportedHandler<Env>;
