// The Internet Sentence — one Cloudflare Worker serves the site (./public) and the API (/api/*).
// Database: D1 (sentence-db). Cache: KV (sentence-cache). Payments: Paddle Billing.

import { isOffensive, isOffensiveName } from './wordfilter';
import { DurableObject } from 'cloudflare:workers';

export interface Env {
  PRESENCE: DurableObjectNamespace<Presence>; // live "online now" counter
  DB: D1Database;
  CACHE: KVNamespace;
  ASSETS: Fetcher;
  SITE_URL: string;
  CONTACT_EMAIL?: string; // Text variable: shown on the site and the legal pages
  // Text variables (Cloudflare → Settings → Variables). Public: they reach the browser.
  PADDLE_ENV?: string; // "sandbox" | "production"
  PADDLE_CLIENT_TOKEN?: string;
  TURNSTILE_SITE_KEY?: string; // Text variable: public key of the Turnstile widget
  TURNSTILE_SECRET?: string;   // Secret: server key of the Turnstile widget
  PADDLE_PRICE_5?: string;
  PADDLE_PRICE_10?: string;
  // Secrets (Cloudflare → Settings → Variables → type Secret).
  PADDLE_WEBHOOK_SECRET?: string;
  ADMIN_TOKEN?: string;
  ADMIN_PAGE_PASSWORD?: string; // Secret: the /admin password (used instead of ADMIN_TOKEN when set)
  IP_SALT?: string;
}

// Tier = the price in US dollars. Normal words are free (tier 0, one per device); big and gold are paid.
const TIERS: Record<number, { cents: number }> = { 5: { cents: 500 }, 10: { cents: 1000 } };
const FREE_TIER = 0;
const FREE_PER_IP_PER_DAY = 10; // shared networks (homes, offices, mobile carriers) get a little room
const DEVICE_COOKIE = 'is_dev';
const MAX_ORDERS_PER_10_MIN = 20;
const REGIONS = new Set(
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ')
);
const UNKNOWN_COUNTRY = 'XX'; // the visitor's country could not be told from their connection
/** The visitor's country, from Cloudflare's view of their connection. The browser never chooses it. */
function visitorCountry(req: Request): string {
  const cc = ((req as Request & { cf?: { country?: string } }).cf?.country ?? '').toUpperCase();
  return REGIONS.has(cc) ? cc : UNKNOWN_COUNTRY;
}
const LANGS = new Set('en ar es fr pt de it ru uk pl nl tr fa ur hi bn id ms fil vi th zh ja ko sw'.split(' '));
const WORD_COLS = 'number, word, tier, handle, country';

// ───────────── milestone words: gold only ─────────────
// Word numbers 1, 100, 1,000 … 1,000,000 can only be gold words ($10). When the count reaches one and
// the next word isn't gold, that word skips ahead one number and the milestone seat stays reserved;
// the next gold word bought takes the earliest open seat, so it lands back in its place in the sentence.
// Both choices are made inside the INSERT statement itself, so two words arriving at once can't collide.
const MILESTONES = [1, 100, 1000, 10000, 100000, 1000000];
const SEQ = `COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'words'), 0)`;
const OPEN_SEATS = `SELECT column1 AS m FROM (VALUES ${MILESTONES.map((m) => `(${m})`).join(',')})
  WHERE column1 <= ${SEQ} AND NOT EXISTS (SELECT 1 FROM words AS taken WHERE taken.number = column1) ORDER BY column1`;
const NEXT_PLAIN = `(CASE WHEN ${SEQ} + 1 IN (${MILESTONES.join(',')}) THEN ${SEQ} + 2 ELSE ${SEQ} + 1 END)`;
const NEXT_GOLD = `COALESCE((${OPEN_SEATS} LIMIT 1), ${SEQ} + 1)`;

// ───────────── helpers ─────────────
class HttpError extends Error {
  constructor(public status: number, msg: string, public codes?: string[]) { super(msg); }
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
 * Content policy for one word. Runs before any checkout opens and before a free word is saved.
 * Blocks links and @mentions (no advertising) and offensive words in every supported language
 * (worker/wordfilter.ts; lists built by scripts/build_blocklist.py).
 */
function isWordAllowed(word: string): boolean {
  const lower = word.toLocaleLowerCase();
  if (/https?:|www\.|\.(com|net|org|io|xyz|me|ly)\b|@/.test(lower)) return false;
  return !isOffensive(word);
}

type WordInput = { word: string; tier: number; handle: string | null; country: string; lang: string };

function parseWordInput(raw: unknown, allowFree = false): WordInput {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'bad_request');
  const r = raw as Record<string, unknown>;
  const word = typeof r.word === 'string' ? r.word.normalize('NFC').trim() : '';
  if (!word) throw new HttpError(400, 'word_required');
  if (/\s/u.test(word)) throw new HttpError(400, 'one_word_only');
  if (visibleLength(word) > 20) throw new HttpError(400, 'word_too_long');
  if (/[\p{Cc}\p{Cf}]/u.test(word.replace(/‍/g, ''))) throw new HttpError(400, 'invalid_characters');
  if (!isWordAllowed(word)) throw new HttpError(400, 'word_not_allowed');
  const tier = Number(r.tier);
  if (!(TIERS[tier] || (allowFree && tier === FREE_TIER))) throw new HttpError(400, 'bad_tier');
  const country = typeof r.country === 'string' ? r.country.toUpperCase() : '';
  if (!REGIONS.has(country) && country !== UNKNOWN_COUNTRY) throw new HttpError(400, 'bad_country');
  const lang = typeof r.lang === 'string' && LANGS.has(r.lang) ? r.lang : 'en';
  let handle: string | null = null;
  if (typeof r.handle === 'string' && r.handle.trim()) {
    handle = r.handle.trim().replace(/^@+/, '');
    // Any script's letters, digits, _ and . (Instagram/TikTok style), up to 24; never a link.
    if (!/^[\p{L}\p{N}_](?:[\p{L}\p{N}_]|\.(?!\.)){0,22}[\p{L}\p{N}_]?$/u.test(handle) || handle.endsWith('.')) throw new HttpError(400, 'bad_handle');
    if (isOffensiveName(handle)) throw new HttpError(400, 'bad_handle');
  }
  return { word, tier, handle, country, lang };
}

/** A partner's share-link slug, if the browser sent a well-formed one. Unknown slugs are dropped in SQL. */
function parseRef(raw: unknown): string | null {
  return typeof raw === 'string' && /^[a-z0-9_-]{1,32}$/.test(raw) ? raw : null;
}
/** Partner slug as stored: the slug if that partner exists, else NULL. */
const REF_SQL = (param: string) => `(SELECT slug FROM partners WHERE slug = ${param})`;

const INVITE_DAYS = 10;
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I/L
function newInviteCode() {
  const b = crypto.getRandomValues(new Uint8Array(10));
  return [...b].map((x) => INVITE_ALPHABET[x % INVITE_ALPHABET.length]).join('');
}
const cleanInvite = (raw: unknown) => (typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');

/** Why a gift link can't be used (or null if it can). */
async function inviteProblem(env: Env, code: string): Promise<string | null> {
  if (code.length !== 10) return 'invite_invalid';
  const inv = await env.DB.prepare(`SELECT used_at, revoked, expires_at FROM invites WHERE code = ?1`).bind(code).first<{ used_at: string | null; revoked: number; expires_at: string }>();
  if (!inv || inv.revoked) return 'invite_invalid';
  if (inv.used_at) return 'invite_used';
  if (inv.expires_at <= now()) return 'invite_expired';
  return null;
}

function priceFor(env: Env, tier: number): string | undefined {
  return ({ 5: env.PADDLE_PRICE_5, 10: env.PADDLE_PRICE_10 } as Record<number, string | undefined>)[tier];
}

// ───────────── the sentence ─────────────
/** Turns a paid order into a word. Idempotent: a repeated webhook returns the same number. */
async function finalizeOrder(env: Env, orderId: string, txnId: string) {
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

// ───────────── Hot path: the newest words ─────────────
// Every open page asks "anything after word N?" every few seconds. Answering each of those
// from D1 would melt under a viral spike, so each Worker instance keeps the newest words in
// memory and refreshes them from D1 at most once every TAIL_TTL_MS. New words show up for
// everyone within ~2 s; the instance that finalized a word sees it at once.
const TAIL_SIZE = 200;
const TAIL_TTL_MS = 2_000;
type WordRow = { number: number } & Record<string, unknown>;
let tail: { at: number; words: WordRow[] } | null = null; // oldest → newest

// Each request runs its own query when the snapshot is stale. A pending D1 promise must not be shared
// between requests: Workers ties I/O to the request that started it, and another request awaiting it can fail.
async function newestWords(env: Env): Promise<WordRow[]> {
  if (tail && Date.now() - tail.at < TAIL_TTL_MS) return tail.words;
  const r = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 ORDER BY number DESC LIMIT ?1`).bind(TAIL_SIZE).all<WordRow>();
  const words = r.results.reverse();
  tail = { at: Date.now(), words };
  return words;
}
function forgetNewestWords() { tail = null; statsMemo = null; overviewMemo.clear(); }

/** After a word is added or removed. KV's free plan allows 1,000 writes a day, so this must
 *  never fail a payment webhook: if the delete is refused, stats just refresh when they expire. */
async function refreshCaches(env: Env) {
  forgetNewestWords();
  try { await env.CACHE.delete('stats'); } catch (e) { console.warn('stats cache not cleared', e); }
}

// Totals come from country_counts (kept by triggers, migration 0008): ~250 rows instead of every word.
async function totalWords(env: Env) {
  const r = await env.DB.prepare(`SELECT COALESCE(SUM(words), 0) AS n FROM country_counts`).first<{ n: number }>();
  return r?.n ?? 0;
}

let statsMemo: { at: number; value: unknown } | null = null;
async function stats(env: Env) {
  if (statsMemo && Date.now() - statsMemo.at < 10_000) return statsMemo.value;
  const cached = await env.CACHE.get('stats', 'json');
  if (cached) { statsMemo = { at: Date.now(), value: cached }; return cached; }
  const [totals, top, open] = await env.DB.batch([
    env.DB.prepare(`SELECT COALESCE(SUM(words), 0) AS total_words, COALESCE(SUM(words > 0 AND country <> 'XX'), 0) AS countries,
                    COALESCE(SUM(gold), 0) AS gold_words FROM country_counts`),
    env.DB.prepare(`SELECT country, words FROM country_counts WHERE words > 0 AND country <> 'XX' ORDER BY words DESC LIMIT 6`),
    env.DB.prepare(OPEN_SEATS),
  ]);
  const out = { ...(totals.results[0] as object), topCountries: top.results, open: (open.results as { m: number }[]).map((r) => r.m) };
  try { await env.CACHE.put('stats', JSON.stringify(out), { expirationTtl: 300 }); } catch (e) { console.warn('stats cache not saved', e); }
  statsMemo = { at: Date.now(), value: out };
  return out;
}



// ───────────── the whole sentence: pages of 500 words ─────────────
// /sentence draws the sentence as pages of a book and loads a page only when it is on screen.
// A full page never changes again (words are final), so it is kept in KV for good and in memory
// for 5 minutes; hiding a word clears its page. Only the last, still-growing page is read from D1.
const PAGE = 500;
const chunkMemo = new Map<number, { at: number; words: unknown[] }>();
async function sentenceChunk(env: Env, p: number) {
  const newest = (await newestWords(env)).at(-1)?.number ?? 0;
  const first = p * PAGE + 1, last = first + PAGE - 1;
  if (first > newest) return { p, full: false, words: [] as unknown[] };
  const full = last < newest;
  const m = chunkMemo.get(p);
  if (m && Date.now() - m.at < (full ? 300_000 : 2_000)) return { p, full, words: m.words };
  let words: unknown[] | null = null;
  if (full) { try { words = await env.CACHE.get<unknown[]>(`chunk:${p}`, 'json'); } catch { /* KV read limit: fall back to D1 */ } }
  if (!words) {
    words = (await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 AND number BETWEEN ?1 AND ?2 ORDER BY number`).bind(first, last).all()).results;
    if (full) { try { await env.CACHE.put(`chunk:${p}`, JSON.stringify(words)); } catch { /* KV write limit: memory still helps */ } }
  }
  if (chunkMemo.size > 300) chunkMemo.clear();
  chunkMemo.set(p, { at: Date.now(), words });
  return { p, full, words };
}
async function forgetChunk(env: Env, number: number) {
  const p = Math.floor((number - 1) / PAGE);
  chunkMemo.delete(p);
  try { await env.CACHE.delete(`chunk:${p}`); } catch (e) { console.warn('chunk cache not cleared', e); }
}

// Where the gold words, the milestone words and (optionally) one country's words are, by number,
// so the zoomed-out view can light them up without loading every page. Memoised 15 s per instance.
const overviewMemo = new Map<string, { at: number; body: unknown }>();
async function overview(env: Env, cc: string) {
  const key = REGIONS.has(cc) ? cc : '-';
  const m = overviewMemo.get(key);
  if (m && Date.now() - m.at < 15_000) return m.body;
  const num = (r: D1Result) => (r.results as { number: number }[]).map((x) => x.number);
  const q = [
    env.DB.prepare(`SELECT number FROM words WHERE hidden = 0 AND tier = 10 ORDER BY number LIMIT 50000`),
    env.DB.prepare(`SELECT number FROM words WHERE hidden = 0 AND number IN (${MILESTONES.join(',')}) ORDER BY number`),
    env.DB.prepare(OPEN_SEATS),
  ];
  if (key !== '-') q.push(env.DB.prepare(`SELECT number FROM words WHERE hidden = 0 AND country = ?1 ORDER BY number LIMIT 50000`).bind(key));
  const [r, st] = await Promise.all([env.DB.batch(q), stats(env) as Promise<{ total_words?: number; countries?: number }>]);
  const body = {
    page: PAGE,
    last: (await newestWords(env)).at(-1)?.number ?? 0,
    total: st.total_words ?? 0,
    countries: st.countries ?? 0,
    gold: num(r[0]),
    ms: num(r[1]),
    open: (r[2].results as { m: number }[]).map((x) => x.m),
    ...(key !== '-' ? { cc: key, mine: num(r[3]) } : {}),
  };
  if (overviewMemo.size > 300) overviewMemo.clear();
  overviewMemo.set(key, { at: Date.now(), body });
  return body;
}

// ───────────── search ─────────────
// Prefix search on words and names (indexes in migration 0004), a country's newest words, or one word by
// number. Each result comes with the two words before and after it. Results are memoised for 30 s per
// Worker instance, so a popular query costs D1 one read every 30 s at most.
type Row = { number: number; word: string; tier: number; handle: string | null; country: string };
const searchMemo = new Map<string, { at: number; body: unknown }>();
const toAsciiDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

async function search(env: Env, rawQ: string, cc: string) {
  const q = rawQ.normalize('NFC').trim().slice(0, 40);
  const key = `${cc}|${q.toLowerCase()}`;
  const hit = searchMemo.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.body;
  const cols = `SELECT ${WORD_COLS} FROM words WHERE hidden = 0`;
  const num = toAsciiDigits(q).replace(/[#,\s٬،.]/g, '');
  let mode = 'word', rows: Row[] = [];
  if (REGIONS.has(cc)) {
    mode = 'country';
    rows = (await env.DB.prepare(`${cols} AND country = ?1 ORDER BY number DESC LIMIT 20`).bind(cc).all<Row>()).results;
  } else if (/^\d{1,9}$/.test(num)) {
    mode = 'number';
    rows = (await env.DB.prepare(`${cols} AND number = ?1`).bind(Number(num)).all<Row>()).results;
  } else if (q.startsWith('@') && q.length > 1) {
    mode = 'name';
    const h = q.slice(1);
    rows = (await env.DB.prepare(`${cols} AND handle >= ?1 COLLATE NOCASE AND handle < ?2 COLLATE NOCASE ORDER BY number DESC LIMIT 20`).bind(h, h + '\uffff').all<Row>()).results;
  } else if (q) {
    const [a, b] = await env.DB.batch([
      env.DB.prepare(`${cols} AND word >= ?1 COLLATE NOCASE AND word < ?2 COLLATE NOCASE ORDER BY number DESC LIMIT 20`).bind(q, q + '\uffff'),
      env.DB.prepare(`${cols} AND handle >= ?1 COLLATE NOCASE AND handle < ?2 COLLATE NOCASE ORDER BY number DESC LIMIT 20`).bind(q, q + '\uffff'),
    ]);
    const seen = new Map<number, Row>();
    for (const r of [...(a.results as Row[]), ...(b.results as Row[])]) seen.set(r.number, r);
    rows = [...seen.values()].sort((x, y) => y.number - x.number).slice(0, 20);
  }
  // Neighbours: at most 20 results × 4 = 80 numbers, under D1's 100 bound parameters.
  const around = [...new Set(rows.flatMap((r) => [r.number - 2, r.number - 1, r.number + 1, r.number + 2]))].filter((n) => n > 0);
  const near = new Map<number, Row>();
  if (around.length) {
    const r = await env.DB.prepare(`${cols} AND number IN (${around.map((_, i) => '?' + (i + 1)).join(',')})`).bind(...around).all<Row>();
    for (const w of r.results) near.set(w.number, w);
  }
  const pick = (n: number) => near.get(n);
  const results = rows.map((r) => ({
    ...r,
    before: [pick(r.number - 2), pick(r.number - 1)].filter(Boolean),
    after: [pick(r.number + 1), pick(r.number + 2)].filter(Boolean),
  }));
  const body = { mode, results };
  if (searchMemo.size > 500) searchMemo.clear();
  searchMemo.set(key, { at: Date.now(), body });
  return body;
}

// ───────────── Paddle ─────────────
/** Paddle-Signature: "ts=…;h1=…", where h1 = HMAC-SHA256(secret, `${ts}:${rawBody}`). */
async function verifyPaddle(env: Env, header: string | null, body: string) {
  if (!env.PADDLE_WEBHOOK_SECRET || !header) return false;
  const pairs = header.split(';').map((p) => p.split('=') as [string, string]);
  const ts = pairs.find(([k]) => k === 'ts')?.[1];
  const sigs = pairs.filter(([k, v]) => k === 'h1' && v).map(([, v]) => v);   // two h1 values while a secret is rotated
  if (!ts || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // replay window: 5 minutes
  const expected = await hmac(env.PADDLE_WEBHOOK_SECRET, `${ts}:${body}`);
  return sigs.some((h) => safeEqual(expected, h));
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

// ───────────── devices & bot check ─────────────
// A random ID in an HttpOnly cookie identifies "this device" for the free word. We store only a
// salted hash of it. Clearing cookies or using private browsing gets around it, so the per-network
// daily limit and Turnstile are what actually stop floods.
function readDevice(req: Request): { id: string; known: boolean } {
  const m = (req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${DEVICE_COOKIE}=([a-f0-9]{32})`));
  return m ? { id: m[1], known: true } : { id: randomId(), known: false };
}
function deviceCookie(id: string, url: URL) {
  return `${DEVICE_COOKIE}=${id}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`;
}
const deviceHash = async (env: Env, id: string) => (await sha256(`${env.IP_SALT ?? ''}:device:${id}`)).slice(0, 40);
async function freeUsed(env: Env, id: string) {
  return !!(await env.DB.prepare(`SELECT 1 FROM free_claims WHERE device_hash = ?1`).bind(await deviceHash(env, id)).first());
}
/** Throws bot_check with Cloudflare's error codes (e.g. invalid-input-secret), so a failure can be told apart. */
async function requireHuman(env: Env, token: unknown, ip: string) {
  if (!env.TURNSTILE_SECRET) return;
  const codes = await turnstileErrors(env, token, ip);
  if (codes) { console.warn('turnstile failed', codes); throw new HttpError(403, 'bot_check', codes); }
}
async function turnstileErrors(env: Env, token: unknown, ip: string): Promise<string[] | null> {
  if (typeof token !== 'string' || !token || token.length > 2048) return ['missing-input-response'];
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET!);
  form.append('response', token);
  form.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const out = (await r.json().catch(() => ({}))) as { success?: boolean; 'error-codes'?: string[]; hostname?: string };
  return out.success === true ? null : [...(out['error-codes'] ?? ['siteverify-' + r.status]), ...(out.hostname ? ['host:' + out.hostname] : [])];
}

// ───────────── routes ─────────────
async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/^\/api/, '');
  const method = req.method;

  if (method === 'GET' && path === '/online') {
    if (req.headers.get('upgrade') !== 'websocket') throw new HttpError(426, 'websocket_only');
    return env.PRESENCE.get(env.PRESENCE.idFromName('global')).fetch(req);
  }

  if (method === 'GET' && path === '/config') {
    const dev = readDevice(req);
    return json({
      paddleEnv: env.PADDLE_ENV === 'production' ? 'production' : 'sandbox',
      paddleToken: env.PADDLE_CLIENT_TOKEN ?? null,
      prices: { 5: env.PADDLE_PRICE_5 ?? null, 10: env.PADDLE_PRICE_10 ?? null },
      turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
      freeUsed: dev.known ? await freeUsed(env, dev.id) : false,
      siteUrl: env.SITE_URL || url.origin,
      contactEmail: env.CONTACT_EMAIL || null,
      country: visitorCountry(req),
    }, 200, dev.known ? {} : { 'set-cookie': deviceCookie(dev.id, url) });
  }

  // A browser arrived through a partner's share link (sent once per browser).
  if (method === 'POST' && path === '/hit') {
    const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const ref = parseRef(body.ref);
    if (ref) await env.DB.prepare(`UPDATE partners SET visits = visits + 1 WHERE slug = ?1`).bind(ref).run();
    return json({ ok: true });
  }

  // Gift link: can this code still be used?
  const giftCheck = /^\/invite\/([A-Za-z0-9-]{1,24})$/.exec(path);
  if (method === 'GET' && giftCheck) {
    const code = cleanInvite(giftCheck[1]);
    const problem = await inviteProblem(env, code);
    if (problem) throw new HttpError(problem === 'invite_invalid' ? 404 : 410, problem);
    const inv = await env.DB.prepare(`SELECT expires_at FROM invites WHERE code = ?1`).bind(code).first<{ expires_at: string }>();
    return json({ ok: true, expiresAt: inv!.expires_at });
  }

  // Gift link: one free gold word. Takes the next ordinary place: milestone seats stay for paid gold words.
  if (method === 'POST' && path === '/invite/redeem') {
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) throw new HttpError(403, 'bad_origin');
    const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const code = cleanInvite(body.code);
    const input = parseWordInput({ ...body, tier: 10, country: visitorCountry(req) });
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    await requireHuman(env, body.turnstile, ip);
    const problem = await inviteProblem(env, code);
    if (problem) throw new HttpError(problem === 'invite_invalid' ? 404 : 410, problem);
    // One transaction: claim the code, then add the word only if this request claimed it.
    const stamp = now(), orderId = `invite_${code}`;
    await env.DB.batch([
      env.DB.prepare(`UPDATE invites SET used_at = ?2 WHERE code = ?1 AND used_at IS NULL AND revoked = 0 AND expires_at > ?2`).bind(code, stamp),
      env.DB.prepare(
        `INSERT OR IGNORE INTO words (number, order_id, word, tier, handle, country, lang, created_at, ref)
         SELECT ${NEXT_PLAIN}, ?2, ?3, 10, ?4, ?5, ?6, ?7, partner FROM invites WHERE code = ?1 AND used_at = ?7`
      ).bind(code, orderId, input.word, input.handle, input.country, input.lang, stamp),
      env.DB.prepare(`UPDATE invites SET word_number = (SELECT number FROM words WHERE order_id = ?2) WHERE code = ?1 AND used_at = ?3`).bind(code, orderId, stamp),
    ]);
    const row = await env.DB.prepare(`SELECT number FROM words WHERE order_id = ?1 AND created_at = ?2`).bind(orderId, stamp).first<{ number: number }>();
    if (!row) throw new HttpError(410, (await inviteProblem(env, code)) ?? 'invite_used');
    await refreshCaches(env);
    return json({ number: row.number, word: input.word, tier: 10, country: input.country, total: await totalWords(env) });
  }

  // A free normal word: one per device, a few per network per day, and a human check.
  if (method === 'POST' && path === '/free') {
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) throw new HttpError(403, 'bad_origin');
    const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const input = parseWordInput({ ...body, tier: FREE_TIER, country: visitorCountry(req) }, true);
    const dev = readDevice(req);
    if (!dev.known) throw new HttpError(400, 'no_device'); // the page sets the cookie via /api/config first
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    await requireHuman(env, body.turnstile, ip);

    const ipHash = (await sha256(`${env.IP_SALT ?? ''}:${ip}`)).slice(0, 32);
    const devHash = await deviceHash(env, dev.id);
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const fromIp = await env.DB.prepare(`SELECT COUNT(*) AS n FROM free_claims WHERE ip_hash = ?1 AND created_at >= ?2`).bind(ipHash, since).first<{ n: number }>();
    if ((fromIp?.n ?? 0) >= FREE_PER_IP_PER_DAY) throw new HttpError(429, 'too_many_free');

    // The primary key makes "one per device" hold even if two requests race.
    const claim = await env.DB.prepare(`INSERT OR IGNORE INTO free_claims (device_hash, ip_hash, created_at) VALUES (?1, ?2, ?3)`).bind(devHash, ipHash, now()).run();
    if (!claim.meta.changes) throw new HttpError(409, 'free_used');
    const row = await env.DB.prepare(
      `INSERT INTO words (number, order_id, word, tier, handle, country, lang, created_at, ref) VALUES (${NEXT_PLAIN}, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ${REF_SQL('?8')}) RETURNING number`
    ).bind(`free_${randomId()}`, input.word, FREE_TIER, input.handle, input.country, input.lang, now(), parseRef(body.ref)).first<{ number: number }>();
    await env.DB.prepare(`UPDATE free_claims SET word_number = ?1 WHERE device_hash = ?2`).bind(row!.number, devHash).run();
    await refreshCaches(env);
    return json({ number: row!.number, word: input.word, tier: FREE_TIER, country: input.country, total: await totalWords(env) });
  }

  if (method === 'GET' && path === '/sentence') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 40, 1), 200);
    const after = Number(url.searchParams.get('after')) || 0;
    const recent = await newestWords(env);
    if (after) {
      const newestNo = recent.at(-1)?.number ?? 0;
      if (after >= newestNo) return json({ words: [] }); // the common case: nothing new
      // The snapshot covers this reader unless they fell more than TAIL_SIZE words behind.
      if (recent.length < TAIL_SIZE || after >= recent[0].number - 1) {
        return json({ words: recent.filter((w) => w.number > after).slice(0, limit) });
      }
      const r = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 AND number > ?1 ORDER BY number ASC LIMIT ?2`).bind(after, limit).all();
      return json({ words: r.results });
    }
    const s = (await stats(env)) as { total_words?: number };
    return json({ words: recent.slice(-limit), total: s.total_words ?? (await totalWords(env)) });
  }

  if (method === 'GET' && path === '/stats') return json(await stats(env));

  const ch = path.match(/^\/chunk\/(\d{1,6})$/);
  if (method === 'GET' && ch) {
    const body = await sentenceChunk(env, Number(ch[1]));
    // A full page can be kept by the browser for 5 minutes; the growing last page never.
    return json(body, 200, body.full ? { 'cache-control': 'public, max-age=300' } : {});
  }
  if (method === 'GET' && path === '/overview') {
    return json(await overview(env, (url.searchParams.get('cc') ?? '').toUpperCase()));
  }
  if (method === 'GET' && path === '/search') {
    return json(await search(env, url.searchParams.get('q') ?? '', (url.searchParams.get('cc') ?? '').toUpperCase()));
  }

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

  // ── Admin dashboard (/admin): every call needs the admin password (ADMIN_PAGE_PASSWORD, else ADMIN_TOKEN) ──
  if (path.startsWith('/admin/')) {
    await requireAdmin(env, req);
    if (method === 'GET' && path === '/admin/summary') return json(await adminSummary(env));
    if (method === 'GET' && path === '/admin/words') return json(await adminWords(env, url));
    if (method === 'GET' && path === '/admin/partners') return json(await adminPartners(env));
    // New partner (name + slug for the share link) with a first gift link.
    if (method === 'POST' && path === '/admin/partners') {
      const body = (await req.json().catch(() => ({}))) as { name?: string; slug?: string };
      const name = (body.name ?? '').trim().slice(0, 60);
      const slug = (body.slug ?? '').trim().toLowerCase();
      if (!name || !/^[a-z0-9_-]{2,32}$/.test(slug)) throw new HttpError(400, 'bad_partner');
      const made = await env.DB.prepare(`INSERT OR IGNORE INTO partners (slug, name, created_at) VALUES (?1, ?2, ?3)`).bind(slug, name, now()).run();
      if (!made.meta.changes) throw new HttpError(409, 'slug_taken');
      return json({ slug, invite: await createInvite(env, slug) });
    }
    if (method === 'POST' && path === '/admin/invites') {
      const body = (await req.json().catch(() => ({}))) as { partner?: string };
      const slug = parseRef(body.partner);
      if (!slug || !(await env.DB.prepare(`SELECT 1 FROM partners WHERE slug = ?1`).bind(slug).first())) throw new HttpError(404, 'no_partner');
      return json({ invite: await createInvite(env, slug) });
    }
    if (method === 'POST' && path === '/admin/invites/revoke') {
      const body = (await req.json().catch(() => ({}))) as { code?: string };
      await env.DB.prepare(`UPDATE invites SET revoked = 1 WHERE code = ?1 AND used_at IS NULL`).bind(cleanInvite(body.code)).run();
      return json({ ok: true });
    }
    // Hide (remove from the sentence) or restore a word. Its number is never reused.
    if (method === 'POST' && path === '/admin/hide') {
      const body = (await req.json().catch(() => ({}))) as { number?: number; hidden?: boolean };
      if (!Number.isInteger(body.number)) throw new HttpError(400, 'bad_request');
      const restore = body.hidden === false;
      // A refunded word stays out: the buyer got their money back.
      const r = await env.DB.prepare(`UPDATE words SET hidden = ?2 WHERE number = ?1
        AND NOT (?2 = 0 AND order_id IN (SELECT id FROM orders WHERE refunded_at IS NOT NULL))`).bind(body.number, restore ? 0 : 1).run();
      if (restore && !r.meta.changes) throw new HttpError(409, 'refunded');
      await refreshCaches(env);
      await forgetChunk(env, body.number as number);
      overviewMemo.clear();
      return json({ ok: true });
    }
  }

  throw new HttpError(404, 'not_found');
}

// ───────── admin ─────────
const ADMIN_MAX_FAILS = 8;            // wrong passwords allowed per address…
const ADMIN_LOCK_SECONDS = 15 * 60;   // …in this window, then that address is locked out
async function requireAdmin(env: Env, req: Request) {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  const key = `adminfail:${(await sha256(`${env.IP_SALT ?? ''}:admin:${ip}`)).slice(0, 32)}`;
  let fails = 0;
  try { fails = Number(await env.CACHE.get(key)) || 0; } catch { /* KV unavailable: still check the password */ }
  if (fails >= ADMIN_MAX_FAILS) throw new HttpError(429, 'locked');
  const token = env.ADMIN_PAGE_PASSWORD || env.ADMIN_TOKEN || '';
  // A short password is treated as not set: the dashboard stays closed until a strong one is configured.
  if (token.length < 12 || !safeEqual(req.headers.get('authorization') ?? '', `Bearer ${token}`)) {
    try { await env.CACHE.put(key, String(fails + 1), { expirationTtl: ADMIN_LOCK_SECONDS }); } catch { /* ignore */ }
    throw new HttpError(401, token.length < 12 ? 'admin_not_configured' : 'unauthorized');
  }
}

/** Start of "today" in Oman (UTC+4), as an ISO timestamp comparable with created_at. */
function omanDayStart(daysAgo = 0) {
  const d = new Date(Date.now() + 4 * 3600_000);
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - 4 * 3600_000 - daysAgo * 86400_000).toISOString();
}

async function adminSummary(env: Env) {
  const today = omanDayStart(), from = omanDayStart(13);
  // Paid = completed with a Paddle transaction. A word's tier is also its list price in USD (5 or 10).
  const PAID = `status = 'completed' AND paddle_txn_id IS NOT NULL`;
  const [w, m, days, sales, countries, pending] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(hidden = 0), 0) AS visible, COALESCE(SUM(hidden = 1), 0) AS hidden,
      COALESCE(SUM(hidden = 0 AND tier = 0), 0) AS free, COALESCE(SUM(hidden = 0 AND tier = 5), 0) AS big, COALESCE(SUM(hidden = 0 AND tier = 10), 0) AS gold,
      COALESCE(SUM(hidden = 0 AND order_id LIKE 'invite_%'), 0) AS gifted,
      COUNT(DISTINCT CASE WHEN hidden = 0 AND country <> 'XX' THEN country END) AS countries, COALESCE(SUM(created_at >= ?1), 0) AS today,
      MAX(number) AS last FROM words`).bind(today),
    env.DB.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(tier), 0) AS gross,
      COALESCE(SUM(refunded_at IS NOT NULL), 0) AS refunds, COALESCE(SUM(CASE WHEN refunded_at IS NOT NULL THEN tier ELSE 0 END), 0) AS refunded,
      COALESCE(SUM(refunded_at IS NULL AND tier = 5), 0) AS big, COALESCE(SUM(refunded_at IS NULL AND tier = 10), 0) AS gold,
      COALESCE(SUM(CASE WHEN completed_at >= ?1 AND refunded_at IS NULL THEN tier ELSE 0 END), 0) AS today
      FROM orders WHERE ${PAID}`).bind(today),
    env.DB.prepare(`SELECT substr(datetime(created_at, '+4 hours'), 1, 10) AS day, COUNT(*) AS words FROM words WHERE created_at >= ?1 GROUP BY day`).bind(from),
    env.DB.prepare(`SELECT substr(datetime(completed_at, '+4 hours'), 1, 10) AS day, COALESCE(SUM(tier), 0) AS usd FROM orders
      WHERE ${PAID} AND refunded_at IS NULL AND completed_at >= ?1 GROUP BY day`).bind(from),
    env.DB.prepare(`SELECT country, COUNT(*) AS n FROM words WHERE hidden = 0 GROUP BY country ORDER BY n DESC LIMIT 10`),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status <> 'completed' AND paddle_txn_id IS NULL AND created_at >= ?1`).bind(omanDayStart(6)),
  ]);
  const money = m.results[0] as Record<string, number>;
  const net = money.gross - money.refunded;
  // Paddle keeps about 10% on small orders (its rate for orders under $10, and 5% + 50¢ on a $10 order).
  const fees = money.big * 0.5 + money.gold * 1.0;
  const byDay = new Map<string, { words: number; usd: number }>();
  for (let i = 13; i >= 0; i--) byDay.set(new Date(Date.parse(omanDayStart(i)) + 4 * 3600_000).toISOString().slice(0, 10), { words: 0, usd: 0 });   // Oman dates
  for (const r of days.results as { day: string; words: number }[]) if (byDay.has(r.day)) byDay.get(r.day)!.words = r.words;
  for (const r of sales.results as { day: string; usd: number }[]) if (byDay.has(r.day)) byDay.get(r.day)!.usd = r.usd;
  return {
    words: w.results[0],
    money: { ...money, net, fees, payout: Math.max(0, net - fees) },
    days: [...byDay].map(([day, v]) => ({ day, ...v })),
    countries: countries.results,
    abandoned7d: (pending.results[0] as { n: number }).n,
    paddleEnv: env.PADDLE_ENV === 'production' ? 'production' : 'sandbox',
  };
}

async function createInvite(env: Env, partner: string) {
  const t = now(), expires = new Date(Date.now() + INVITE_DAYS * 86400_000).toISOString();
  for (let i = 0; i < 5; i++) {
    const code = newInviteCode();
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO invites (code, partner, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)`).bind(code, partner, t, expires).run();
    if (r.meta.changes) return { code, expiresAt: expires };
  }
  throw new HttpError(500, 'no_code');
}

/** Each partner: visits through the share link, words and paid sales they brought, and their gift links. */
async function adminPartners(env: Env) {
  const [partners, invites] = await env.DB.batch([
    env.DB.prepare(`SELECT p.slug, p.name, p.created_at, p.visits,
        (SELECT COUNT(*) FROM words WHERE ref = p.slug AND hidden = 0 AND order_id NOT LIKE 'invite_%') AS words,
        (SELECT COUNT(*) FROM orders WHERE ref = p.slug AND status = 'completed' AND paddle_txn_id IS NOT NULL AND refunded_at IS NULL) AS sales,
        (SELECT COALESCE(SUM(tier), 0) FROM orders WHERE ref = p.slug AND status = 'completed' AND paddle_txn_id IS NOT NULL AND refunded_at IS NULL) AS usd
      FROM partners AS p ORDER BY p.created_at DESC`),
    env.DB.prepare(`SELECT i.code, i.partner, i.created_at, i.expires_at, i.used_at, i.revoked, i.word_number, w.word
      FROM invites AS i LEFT JOIN words AS w ON w.number = i.word_number ORDER BY i.created_at DESC`),
  ]);
  return { partners: partners.results, invites: invites.results, now: now() };
}

/** Newest words first, 50 at a time. q: "#123" (number), "@name" (username) or text inside a word. */
async function adminWords(env: Env, url: URL) {
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60);
  const before = Number(url.searchParams.get('before')) || 2 ** 31;
  let where = 'w.number < ?1', arg: string | number | null = null;
  if (/^#?\d+$/.test(q)) return { words: (await env.DB.prepare(`SELECT w.number, w.word, w.tier, w.handle, w.country, w.hidden, w.created_at,
      o.refunded_at IS NOT NULL AS refunded, o.paddle_txn_id IS NOT NULL AS paid, w.order_id LIKE 'invite_%' AS gifted, w.ref
    FROM words AS w LEFT JOIN orders AS o ON o.id = w.order_id WHERE w.number = ?1`).bind(Number(q.replace('#', ''))).all()).results };
  else if (q.startsWith('@')) { where += ` AND lower(w.handle) LIKE ?2`; arg = `%${q.slice(1).toLowerCase()}%`; }
  else if (q) { where += ` AND lower(w.word) LIKE ?2`; arg = `%${q.toLowerCase()}%`; }
  const stmt = env.DB.prepare(`SELECT w.number, w.word, w.tier, w.handle, w.country, w.hidden, w.created_at,
      o.refunded_at IS NOT NULL AS refunded, o.paddle_txn_id IS NOT NULL AS paid, w.order_id LIKE 'invite_%' AS gifted, w.ref
    FROM words AS w LEFT JOIN orders AS o ON o.id = w.order_id WHERE ${where} ORDER BY w.number DESC LIMIT 50`);
  const rows = await (arg === null ? stmt.bind(before) : stmt.bind(before, arg)).all();
  return { words: rows.results };
}

/** /w/123 — the link people share. Social apps read these tags to build the preview card. */
async function sharePage(env: Env, n: number, url: URL): Promise<Response> {
  const w = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE number = ?1 AND hidden = 0`).bind(n).first<{ number: number; word: string }>();
  if (!w) return Response.redirect(new URL('/sentence', url).toString(), 302);
  const site = env.SITE_URL || url.origin;
  const title = escapeHtml(`Word #${w.number.toLocaleString('en-US')}: “${w.word}” — The Internet Sentence`);
  const desc = 'The whole world is writing one sentence. Add your word — it’s free.';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="description" content="${desc}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="${site}/og.png"><meta property="og:url" content="${site}/w/${w.number}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:image" content="${site}/og.png">
<meta http-equiv="refresh" content="0; url=/sentence#${w.number}"></head><body style="background:#16140F;color:#F1EADB;font-family:system-ui">
<p><a href="/sentence#${w.number}" style="color:#F2C14E">${title}</a></p></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}

// ───────────── Online now ─────────────
// One Durable Object holds a WebSocket per open page and tells everyone how many there are.
// Uses the Hibernation API: while nothing changes the object sleeps and costs nothing, and
// sockets stay open. Clients never send messages (incoming messages are what's billed);
// the object pushes the count — when people join/leave (batched every 2 s) and every 30 s
// as a keep-alive. Outgoing WebSocket messages are free.
export class Presence extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ online: this.ctx.getWebSockets().length }));
    await this.soon();
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage() { /* clients don't talk; ignore */ }
  async webSocketClose(ws: WebSocket) { try { ws.close(); } catch {} await this.soon(); }
  async webSocketError() { await this.soon(); }
  /** Broadcast within ~2 s, so a burst of joins becomes one message. */
  private async soon() {
    const at = await this.ctx.storage.getAlarm();
    if (!at || at > Date.now() + 2000) await this.ctx.storage.setAlarm(Date.now() + 2000);
  }
  async alarm() {
    const sockets = this.ctx.getWebSockets();
    const msg = JSON.stringify({ online: sockets.length });
    for (const ws of sockets) { try { ws.send(msg); } catch {} }
    if (sockets.length) await this.ctx.storage.setAlarm(Date.now() + 30_000); // keep-alive + refresh
  }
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
      if (e instanceof HttpError) return json({ error: e.message, ...(e.codes ? { codes: e.codes } : {}) }, e.status);
      console.error(e);
      return json({ error: 'server', detail: String((e as Error)?.message ?? e).slice(0, 160) }, 500);
    }
  },

  // Every hour: unpaid orders older than a day are marked failed (keeps the table small and the rate limit fair).
  async scheduled(_c: ScheduledController, env: Env) {
    const cutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
    await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE status = 'created' AND created_at < ?1`).bind(cutoff).run();
  },
} satisfies ExportedHandler<Env>;
