// Caches of the newest words, totals, sentence pages and the overview.
import { REGIONS, WORD_COLS } from './config';
import type { Env } from './env';
import { json } from './http';
import { MILESTONES, OPEN_SEATS } from './numbering';

// ───────────── Hot path: the newest words ─────────────
// Every open page asks "anything after word N?" every few seconds. Answering each of those
// from D1 would melt under a viral spike, so each Worker instance keeps the newest words in
// memory and refreshes them from D1 at most once every TAIL_TTL_MS. New words show up for
// everyone within ~2 s; the instance that finalized a word sees it at once.
export const TAIL_SIZE = 200;
export const TAIL_TTL_MS = 2_000;
export type WordRow = { number: number } & Record<string, unknown>;
export let tail: { at: number; words: WordRow[] } | null = null; // oldest → newest

// Each request runs its own query when the snapshot is stale. A pending D1 promise must not be shared
// between requests: Workers ties I/O to the request that started it, and another request awaiting it can fail.
export async function newestWords(env: Env): Promise<WordRow[]> {
  if (tail && Date.now() - tail.at < TAIL_TTL_MS) return tail.words;
  const r = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 ORDER BY number DESC LIMIT ?1`).bind(TAIL_SIZE).all<WordRow>();
  const words = r.results.reverse();
  tail = { at: Date.now(), words };
  return words;
}
export function forgetNewestWords() { tail = null; statsMemo = null; overviewMemo.clear(); }

/** After a word is added or removed. KV's free plan allows 1,000 writes a day, so this must
 *  never fail a payment webhook: if the delete is refused, stats just refresh when they expire. */
export async function refreshCaches(env: Env) {
  forgetNewestWords();
  try { await env.CACHE.delete('stats'); } catch (e) { console.warn('stats cache not cleared', e); }
}

// Totals come from country_counts (kept by triggers, migration 0008): ~250 rows instead of every word.
export async function totalWords(env: Env) {
  const r = await env.DB.prepare(`SELECT COALESCE(SUM(words), 0) AS n FROM country_counts`).first<{ n: number }>();
  return r?.n ?? 0;
}

export let statsMemo: { at: number; value: unknown } | null = null;
export async function stats(env: Env) {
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
export const PAGE = 500;
export const chunkMemo = new Map<number, { at: number; words: unknown[] }>();
export async function sentenceChunk(env: Env, p: number) {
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
export async function forgetChunk(env: Env, number: number) {
  const p = Math.floor((number - 1) / PAGE);
  chunkMemo.delete(p);
  try { await env.CACHE.delete(`chunk:${p}`); } catch (e) { console.warn('chunk cache not cleared', e); }
}

// Where the gold words, the milestone words and (optionally) one country's words are, by number,
// so the zoomed-out view can light them up without loading every page. Memoised 15 s per instance.
export const overviewMemo = new Map<string, { at: number; body: unknown }>();
export async function overview(env: Env, cc: string) {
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
