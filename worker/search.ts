// Search inside the sentence.
import { REGIONS, WORD_COLS } from './config';
import type { Env } from './env';

// ───────────── search ─────────────
// Prefix search on words and names (indexes in migration 0004), a country's newest words, or one word by
// number. Each result comes with the two words before and after it. Results are memoised for 30 s per
// Worker instance, so a popular query costs D1 one read every 30 s at most.
export type Row = { number: number; word: string; tier: number; handle: string | null; country: string };
export const searchMemo = new Map<string, { at: number; body: unknown }>();
export const toAsciiDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

export async function search(env: Env, rawQ: string, cc: string) {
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
