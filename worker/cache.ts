// What every open page keeps asking for, held in each Worker instance's memory:
// the newest words, the total, recent changes and page versions.
//
// One source of truth for counts: country_counts (kept by triggers, migration 0008).
// One version for the whole sentence: the newest seq in word_changes (migration 0009).
// Each instance asks D1 "anything after version V?" at most once every FEED_TTL_MS; when nothing
// changed that is one indexed query returning no rows. Totals, the newest words and page
// versions are read again only when the version moved.
import { REGIONS, WORD_COLS } from './config';
import type { Env } from './env';
import { MILESTONES, OPEN_SEATS } from './numbering';

export type WordRow = { number: number; word: string; tier: number; handle: string | null; country: string };
type Change = { seq: number; number: number; kind: 'add' | 'hide' | 'show' | 'delete' };

export const PAGE = 500;           // words per sentence page (also in migration 0009's triggers)
const NEWEST = 200;                // newest visible words kept for first loads
const LOG_KEEP = 2000;             // recent changes kept for readers who poll with an older version
const FEED_TTL_MS = 2_000;         // how stale an instance may be (a writer refreshes at once)

type State = {
  at: number;
  version: number;                 // newest seq seen
  logFrom: number;                 // changes after this version are all in `log`
  log: Change[];
  words: Map<number, WordRow & { hidden: number }>;   // current rows of numbers in `log`
  newest: WordRow[];               // oldest → newest
  total: number;
  lastNumber: number;              // sqlite_sequence for words: the highest number ever given
  pages: Map<number, number>;      // page → version
};
let state: State | null = null;

const ttl = (env: Env) => (env.FEED_TTL_MS !== undefined ? Number(env.FEED_TTL_MS) : FEED_TTL_MS);

// Each request runs its own queries when the snapshot is stale. A pending D1 promise must not be shared
// between requests: Workers ties I/O to the request that started it, and another request awaiting it can fail.
export async function current(env: Env, force = false): Promise<State> {
  if (state && !force && Date.now() - state.at < ttl(env)) return state;
  if (!state) return (state = await fullLoad(env));
  const changes = await env.DB.prepare(
    `SELECT c.seq, c.number, c.kind, w.word, w.tier, w.handle, w.country, w.hidden
     FROM word_changes AS c LEFT JOIN words AS w ON w.number = c.number WHERE c.seq > ?1 ORDER BY c.seq LIMIT ?2`
  ).bind(state.version, LOG_KEEP).all<Change & Partial<WordRow> & { hidden: number | null }>();
  const rows = changes.results;
  if (!rows.length) { state.at = Date.now(); return state; }
  // The version went backwards (a restored backup) or too much changed at once: start over.
  if (rows.length >= LOG_KEEP) return (state = await fullLoad(env));
  const fresh = await loadFigures(env);
  // Two requests on this instance may refresh at the same time: apply only what is newer than what
  // the other one already applied, and never move the version backwards.
  const s = state;
  if (rows.at(-1)!.seq <= s.version) { s.at = Date.now(); return s; }
  for (const r of rows) {
    if (r.seq <= s.version) continue;
    s.log.push({ seq: r.seq, number: r.number, kind: r.kind });
    if (r.word === null || r.word === undefined) s.words.delete(r.number);
    else s.words.set(r.number, { number: r.number, word: r.word, tier: r.tier!, handle: r.handle ?? null, country: r.country!, hidden: r.hidden ?? 0 });
  }
  if (s.log.length > LOG_KEEP) {
    const drop = s.log.splice(0, s.log.length - LOG_KEEP);
    s.logFrom = drop.at(-1)!.seq;
    const kept = new Set(s.log.map((c) => c.number));
    for (const n of drop) if (!kept.has(n.number)) s.words.delete(n.number);
  }
  Object.assign(s, fresh, { at: Date.now(), version: Math.max(s.version, rows.at(-1)!.seq) });
  return s;
}

async function loadFigures(env: Env) {
  const [newest, total, seq, pages] = await env.DB.batch([
    env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 ORDER BY number DESC LIMIT ?1`).bind(NEWEST),
    env.DB.prepare(`SELECT COALESCE(SUM(words), 0) AS n FROM country_counts`),
    env.DB.prepare(`SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'words'), 0) AS n`),
    env.DB.prepare(`SELECT p, v FROM page_versions`),
  ]);
  return {
    newest: (newest.results as WordRow[]).reverse(),
    total: (total.results[0] as { n: number }).n,
    lastNumber: (seq.results[0] as { n: number }).n,
    pages: new Map((pages.results as { p: number; v: number }[]).map((r) => [r.p, r.v])),
  };
}

async function fullLoad(env: Env): Promise<State> {
  const v = await env.DB.prepare(`SELECT COALESCE(MAX(seq), 0) AS v FROM word_changes`).first<{ v: number }>();
  const version = v?.v ?? 0;
  return { at: Date.now(), version, logFrom: version, log: [], words: new Map(), ...(await loadFigures(env)) };
}

/** After this instance wrote to the sentence: see the change at once, and (LIVE_PUSH=on) tell open pages. */
export async function refreshCaches(env: Env) {
  const s = await current(env, true);
  if (env.LIVE_PUSH === 'on') {
    try { await env.PRESENCE.get(env.PRESENCE.idFromName('global')).changed(s.version); }
    catch (e) { console.warn('live push failed', e); }   // pages still poll
  }
  return s;
}

/** The number the next free or big word is likely to get (milestone seats are kept for gold words). */
export function nextNumber(s: State) {
  const n = s.lastNumber + 1;
  return MILESTONES.includes(n) ? n + 1 : n;
}

export async function newestWords(env: Env): Promise<WordRow[]> {
  return (await current(env)).newest;
}

export async function totalWords(env: Env) {
  return (await current(env)).total;
}

/**
 * What changed after `since`: words now visible (new, restored, or a gold word landing in an earlier seat)
 * and numbers no longer visible. `reset` means the reader is too far behind and should load again.
 */
export async function changesSince(env: Env, since: number, limit: number, want = 0) {
  // `want`: a version the page was just told about (live push). If this instance has not seen it yet,
  // look now instead of waiting for the next 2-second refresh. Once seen, others are served from memory.
  let s = await current(env);
  if (want > s.version) s = await current(env, true);
  const head = { version: s.version, total: s.total, next: nextNumber(s) };
  if (since >= s.version) return { ...head, words: [] as WordRow[], removed: [] as number[] };
  if (since < s.logFrom) return { ...head, reset: true, words: [] as WordRow[], removed: [] as number[] };
  const touched = new Set<number>();
  for (const c of s.log) if (c.seq > since) touched.add(c.number);
  const words: WordRow[] = [], removed: number[] = [];
  for (const n of [...touched].sort((a, b) => a - b)) {
    const w = s.words.get(n);
    if (w && !w.hidden) words.push({ number: w.number, word: w.word, tier: w.tier, handle: w.handle, country: w.country });
    else removed.push(n);
  }
  if (words.length > limit) return { ...head, reset: true, words: [] as WordRow[], removed: [] as number[] };
  return { ...head, words, removed };
}

// ───────────── stats ─────────────
// Recomputed only when the sentence version moved; between changes every request is served from memory.
let statsMemo: { version: number; value: Record<string, unknown> } | null = null;
export async function stats(env: Env) {
  const s = await current(env);
  if (statsMemo && statsMemo.version === s.version) return statsMemo.value;
  const [totals, top, open] = await env.DB.batch([
    env.DB.prepare(`SELECT COALESCE(SUM(words), 0) AS total_words, COALESCE(SUM(words > 0 AND country <> 'XX'), 0) AS countries,
                    COALESCE(SUM(gold), 0) AS gold_words FROM country_counts`),
    env.DB.prepare(`SELECT country, words FROM country_counts WHERE words > 0 AND country <> 'XX' ORDER BY words DESC LIMIT 6`),
    env.DB.prepare(OPEN_SEATS),
  ]);
  const value = {
    ...(totals.results[0] as object), topCountries: top.results, open: (open.results as { m: number }[]).map((r) => r.m),
    version: s.version, next: nextNumber(s),
  };
  statsMemo = { version: s.version, value };
  return value;
}

// ───────────── the whole sentence: pages of 500 words ─────────────
// /sentence draws the sentence as pages of a book and loads a page only when it is on screen.
// A page is stored in KV under its version (page_versions), so a word that lands in or leaves an old
// page gives it a new key and every instance loads it again. The last, still-growing page is never kept in KV.
const chunkMemo = new Map<number, { v: number; words: unknown[] }>();
export async function sentenceChunk(env: Env, p: number) {
  const s = await current(env);
  const newest = s.newest.at(-1)?.number ?? 0;
  const first = p * PAGE + 1, last = first + PAGE - 1;
  const v = s.pages.get(p) ?? 0;
  if (first > newest) return { p, v, full: false, words: [] as unknown[] };
  const full = last < newest;
  const m = chunkMemo.get(p);
  if (m && m.v === v) return { p, v, full, words: m.words };
  let words: unknown[] | null = null;
  const key = `chunk:${p}:${v}`;
  if (full) { try { words = await env.CACHE.get<unknown[]>(key, 'json'); } catch { /* KV read limit: fall back to D1 */ } }
  if (!words) {
    words = (await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 AND number BETWEEN ?1 AND ?2 ORDER BY number`).bind(first, last).all()).results;
    // Old versions expire on their own after 30 days.
    if (full) { try { await env.CACHE.put(key, JSON.stringify(words), { expirationTtl: 30 * 86400 }); } catch { /* KV write limit: memory still helps */ } }
  }
  if (chunkMemo.size > 300) chunkMemo.clear();
  chunkMemo.set(p, { v, words });
  return { p, v, full, words };
}

// Where the gold words, the milestone words and (optionally) one country's words are, by number,
// so the zoomed-out view can light them up without loading every page. Kept 15 s per instance,
// or until the sentence changes, whichever is later.
const overviewMemo = new Map<string, { at: number; version: number; body: unknown }>();
export async function overview(env: Env, cc: string) {
  const key = REGIONS.has(cc) ? cc : '-';
  const s = await current(env);
  const m = overviewMemo.get(key);
  if (m && (m.version === s.version || Date.now() - m.at < 15_000)) return m.body;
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
    last: s.newest.at(-1)?.number ?? 0,
    total: st.total_words ?? 0,
    countries: st.countries ?? 0,
    version: s.version,
    pages: Object.fromEntries(s.pages),
    gold: num(r[0]),
    ms: num(r[1]),
    open: (r[2].results as { m: number }[]).map((x) => x.m),
    ...(key !== '-' ? { cc: key, mine: num(r[3]) } : {}),
  };
  if (overviewMemo.size > 300) overviewMemo.clear();
  overviewMemo.set(key, { at: Date.now(), version: s.version, body });
  return body;
}
