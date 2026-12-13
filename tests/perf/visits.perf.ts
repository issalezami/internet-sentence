// Cost model: replays a mix of visits against the Worker in-process and counts every D1 row read/written
// and every KV operation. Time is moved forward between requests so in-memory caches expire as they would
// on a quiet instance (the costly case). Run: npm run perf  (writes .perf/<label>.json)
import { it } from 'vitest';
import { env } from 'cloudflare:test';
import worker from '../../worker/index';

const VISITS = Number(process.env.PERF_VISITS || 1000);
const LABEL = process.env.PERF_LABEL || 'current';
const SITE = 'https://theinternetsentence.xyz';

type Count = { d1Read: number; d1Write: number; d1Queries: number; kvRead: number; kvWrite: number; requests: number };
const c: Count = { d1Read: 0, d1Write: 0, d1Queries: 0, kvRead: 0, kvWrite: 0, requests: 0 };
const lat = new Map<string, number[]>();

function countMeta(r: any) { c.d1Queries++; c.d1Read += r?.meta?.rows_read ?? 0; c.d1Write += r?.meta?.rows_written ?? 0; return r; }
function wrapStmt(s: any): any {
  return {
    bind: (...a: unknown[]) => wrapStmt(s.bind(...a)),
    all: async () => countMeta(await s.all()),
    run: async () => countMeta(await s.run()),
    raw: async (o?: unknown) => s.raw(o),
    first: async (col?: string) => { const r = countMeta(await s.all()); const row = r.results?.[0] ?? null; return col ? row?.[col] ?? null : row; },
    __inner: s,
  };
}
const DB = {
  prepare: (q: string) => wrapStmt(env.DB.prepare(q)),
  batch: async (list: any[]) => (await env.DB.batch(list.map((s) => s.__inner))).map(countMeta),
  exec: (q: string) => env.DB.exec(q),
};
const CACHE = {
  get: (k: string, o?: any) => { c.kvRead++; return env.CACHE.get(k, o); },
  put: (k: string, v: string, o?: any) => { c.kvWrite++; return env.CACHE.put(k, v, o); },
  delete: (k: string) => { c.kvWrite++; return env.CACHE.delete(k); },
};
const wenv: any = { ...env, DB, CACHE, FEED_TTL_MS: undefined, TURNSTILE_SECRET: undefined, RL_WRITE: undefined, RL_LOOKUP: undefined };

let clock = Date.parse('2026-12-13T10:00:00Z');
const realNow = Date.now;
async function hit(route: string, path: string, init: RequestInit & { ip?: string } = {}) {
  clock += 2_100;                                   // every request finds a 2 s cache stale
  const t0 = realNow();
  const res = await worker.fetch(new Request(SITE + path, { ...init, headers: { origin: SITE, 'content-type': 'application/json', 'cf-connecting-ip': init.ip ?? '203.0.113.9', ...(init.headers ?? {}) } }) as any, wenv, {} as any);
  const ms = realNow() - t0;
  c.requests++;
  (lat.get(route) ?? lat.set(route, []).get(route)!).push(ms);
  return res;
}
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };

it(`replays ${VISITS} visits`, async () => {
  Date.now = () => clock;
  // A sentence with 5,000 words already (counters built by the triggers as words are inserted).
  await env.DB.prepare(`DELETE FROM words`).run();
  await env.DB.prepare(`WITH RECURSIVE n(x) AS (SELECT 2 UNION ALL SELECT x + 1 FROM n WHERE x < 5001)
    INSERT INTO words (number, order_id, word, tier, handle, country, lang, hidden, created_at)
    SELECT x, 'seed_' || x, 'w' || x, CASE WHEN x % 50 = 0 THEN 10 ELSE 0 END, NULL, CASE x % 4 WHEN 0 THEN 'OM' WHEN 1 THEN 'SA' WHEN 2 THEN 'US' ELSE 'EG' END, 'en', 0, '2026-12-01T00:00:00Z' FROM n WHERE x NOT IN (100, 1000)`).run();
  await env.DB.prepare(`UPDATE sqlite_sequence SET seq = 5001 WHERE name = 'words'`).run();
  const hasFeed = !!(await env.DB.prepare(`SELECT name FROM sqlite_master WHERE name = 'word_changes'`).first());
  Object.assign(c, { d1Read: 0, d1Write: 0, d1Queries: 0, kvRead: 0, kvWrite: 0, requests: 0 });

  let version = 0, last = 5001;
  for (let v = 0; v < VISITS; v++) {
    const ip = `198.51.${(v >> 8) & 255}.${v & 255}`;
    const cfg = await hit('config', '/api/config', { ip });
    const cookie = (cfg.headers.get('set-cookie') ?? '').split(';')[0];
    const s = (await (await hit('sentence', '/api/sentence?limit=50', { ip })).json()) as any;
    version = s.version ?? version; last = s.words?.at(-1)?.number ?? last;
    await hit('stats', '/api/stats', { ip });
    // One visit in ten writes a free word.
    if (v % 10 === 0) await hit('free', '/api/free', { method: 'POST', ip, headers: { cookie }, body: JSON.stringify({ word: `v${v}` }) });
    // About a minute on the page: 8 polls.
    for (let p = 0; p < 8; p++) {
      const r = (await (await hit('poll', hasFeed ? `/api/sentence?since=${version}&limit=50` : `/api/sentence?after=${last}&limit=20`, { ip })).json()) as any;
      if (r.version !== undefined) version = r.version;
      if (r.words?.length) last = Math.max(last, ...r.words.map((w: any) => w.number));
    }
    // One visit in five opens the whole sentence: overview and two pages.
    if (v % 5 === 0) {
      await hit('overview', '/api/overview', { ip });
      await hit('chunk', `/api/chunk/${v % 10}`, { ip });
      await hit('chunk', `/api/chunk/9`, { ip });
    }
  }
  Date.now = realNow;
  const per1k = (n: number) => Math.round((n / VISITS) * 1000);
  // Paid plan list prices: D1 $0.001 per M rows read, $1 per M rows written; KV $0.50 per M reads,
  // $5 per M writes/deletes; Workers $0.30 per M requests (before free allowances).
  const cost = (per1k(c.d1Read) * 0.001 + per1k(c.d1Write) * 1 + per1k(c.kvRead) * 0.5 + per1k(c.kvWrite) * 5 + per1k(c.requests) * 0.3) / 1e6;
  const latency = Object.fromEntries([...lat].map(([k, a]) => [k, { n: a.length, p50: pct(a, 50), p95: pct(a, 95), p99: pct(a, 99) }]));
  const out = { label: LABEL, visits: VISITS, per1kVisits: { requests: per1k(c.requests), d1Queries: per1k(c.d1Queries), d1RowsRead: per1k(c.d1Read), d1RowsWritten: per1k(c.d1Write), kvReads: per1k(c.kvRead), kvWrites: per1k(c.kvWrite) }, usdPer1kVisits: Number(cost.toFixed(6)), latencyMs: latency };
  console.log('PERF ' + JSON.stringify(out));
}, 600_000);
