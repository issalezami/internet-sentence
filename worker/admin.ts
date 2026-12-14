// Figures and word lists for the admin dashboard.
import type { Env } from './env';

/** Start of "today" in Oman (UTC+4), as an ISO timestamp comparable with created_at. */
export function omanDayStart(daysAgo = 0) {
  const d = new Date(Date.now() + 4 * 3600_000);
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - 4 * 3600_000 - daysAgo * 86400_000).toISOString();
}

export async function adminSummary(env: Env) {
  const today = omanDayStart(), from = omanDayStart(13);
  const [w, days, countries] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(hidden = 0), 0) AS visible, COALESCE(SUM(hidden = 1), 0) AS hidden,
      COALESCE(SUM(hidden = 0 AND tier = 0), 0) AS free, COALESCE(SUM(hidden = 0 AND tier = 5), 0) AS big, COALESCE(SUM(hidden = 0 AND tier = 10), 0) AS gold,
      COALESCE(SUM(hidden = 0 AND order_id LIKE 'invite_%'), 0) AS gifted,
      (SELECT COUNT(*) FROM country_counts WHERE words > 0 AND country <> 'XX') AS countries, COALESCE(SUM(created_at >= ?1), 0) AS today,
      MAX(number) AS last FROM words`).bind(today),
    env.DB.prepare(`SELECT substr(datetime(created_at, '+4 hours'), 1, 10) AS day, COUNT(*) AS words FROM words WHERE created_at >= ?1 GROUP BY day`).bind(from),
    // From the counters (about 250 rows), not a scan of every word.
    env.DB.prepare(`SELECT country, words AS n FROM country_counts WHERE words > 0 ORDER BY words DESC LIMIT 10`),
  ]);
  const byDay = new Map<string, { words: number }>();
  for (let i = 13; i >= 0; i--) byDay.set(new Date(Date.parse(omanDayStart(i)) + 4 * 3600_000).toISOString().slice(0, 10), { words: 0 });   // Oman dates
  for (const r of days.results as { day: string; words: number }[]) if (byDay.has(r.day)) byDay.get(r.day)!.words = r.words;
  return {
    words: w.results[0],
    days: [...byDay].map(([day, v]) => ({ day, ...v })),
    countries: countries.results,
  };
}

/** Newest words first, 50 at a time. q: "#123" (number), "@name" (username) or text inside a word. */
export async function adminWords(env: Env, url: URL) {
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60);
  const before = Number(url.searchParams.get('before')) || 2 ** 31;
  let where = 'w.number < ?1', arg: string | number | null = null;
  if (/^#?\d+$/.test(q)) return { words: (await env.DB.prepare(`SELECT w.number, w.word, w.tier, w.handle, w.country, w.hidden, w.created_at,
      o.refunded_at IS NOT NULL AS refunded, o.pay_txn_id IS NOT NULL AS paid, w.order_id LIKE 'invite_%' AS gifted, w.ref
    FROM words AS w LEFT JOIN orders AS o ON o.id = w.order_id WHERE w.number = ?1`).bind(Number(q.replace('#', ''))).all()).results };
  else if (q.startsWith('@')) { where += ` AND lower(w.handle) LIKE ?2`; arg = `%${q.slice(1).toLowerCase()}%`; }
  else if (q) { where += ` AND lower(w.word) LIKE ?2`; arg = `%${q.toLowerCase()}%`; }
  const stmt = env.DB.prepare(`SELECT w.number, w.word, w.tier, w.handle, w.country, w.hidden, w.created_at,
      o.refunded_at IS NOT NULL AS refunded, o.pay_txn_id IS NOT NULL AS paid, w.order_id LIKE 'invite_%' AS gifted, w.ref
    FROM words AS w LEFT JOIN orders AS o ON o.id = w.order_id WHERE ${where} ORDER BY w.number DESC LIMIT 50`);
  const rows = await (arg === null ? stmt.bind(before) : stmt.bind(before, arg)).all();
  return { words: rows.results };
}
