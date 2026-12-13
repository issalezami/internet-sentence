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
  // Paid = completed with a Paddle transaction. A word's tier is also its list price in USD (5 or 10).
  const PAID = `status = 'completed' AND paddle_txn_id IS NOT NULL`;
  const [w, m, days, sales, countries, pending, pay] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(hidden = 0), 0) AS visible, COALESCE(SUM(hidden = 1), 0) AS hidden,
      COALESCE(SUM(hidden = 0 AND tier = 0), 0) AS free, COALESCE(SUM(hidden = 0 AND tier = 5), 0) AS big, COALESCE(SUM(hidden = 0 AND tier = 10), 0) AS gold,
      COALESCE(SUM(hidden = 0 AND order_id LIKE 'invite_%'), 0) AS gifted,
      (SELECT COUNT(*) FROM country_counts WHERE words > 0 AND country <> 'XX') AS countries, COALESCE(SUM(created_at >= ?1), 0) AS today,
      MAX(number) AS last FROM words`).bind(today),
    env.DB.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(tier), 0) AS gross,
      COALESCE(SUM(refunded_at IS NOT NULL), 0) AS refunds, COALESCE(SUM(CASE WHEN refunded_at IS NOT NULL THEN tier ELSE 0 END), 0) AS refunded,
      COALESCE(SUM(refunded_at IS NULL AND tier = 5), 0) AS big, COALESCE(SUM(refunded_at IS NULL AND tier = 10), 0) AS gold,
      COALESCE(SUM(CASE WHEN completed_at >= ?1 AND refunded_at IS NULL THEN tier ELSE 0 END), 0) AS today
      FROM orders WHERE ${PAID}`).bind(today),
    env.DB.prepare(`SELECT substr(datetime(created_at, '+4 hours'), 1, 10) AS day, COUNT(*) AS words FROM words WHERE created_at >= ?1 GROUP BY day`).bind(from),
    env.DB.prepare(`SELECT substr(datetime(completed_at, '+4 hours'), 1, 10) AS day, COALESCE(SUM(tier), 0) AS usd FROM orders
      WHERE ${PAID} AND refunded_at IS NULL AND completed_at >= ?1 GROUP BY day`).bind(from),
    // From the counters (about 250 rows), not a scan of every word.
    env.DB.prepare(`SELECT country, words AS n FROM country_counts WHERE words > 0 ORDER BY words DESC LIMIT 10`),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status <> 'completed' AND paddle_txn_id IS NULL AND created_at >= ?1`).bind(omanDayStart(6)),
    // Payments that need a person: a second charge for one word (refund it in Paddle), disputes, partial refunds.
    env.DB.prepare(`SELECT
        (SELECT COUNT(*) FROM payment_events WHERE result = 'duplicate_payment') AS duplicatePayments,
        (SELECT COUNT(*) FROM payment_events WHERE result IN ('unknown_order', 'no_order', 'mismatch')) AS unmatched,
        (SELECT COUNT(*) FROM orders WHERE money_state = 'disputed') AS disputed,
        (SELECT COUNT(*) FROM orders WHERE money_state = 'partially_refunded') AS partiallyRefunded,
        (SELECT MAX(received_at) FROM payment_events) AS lastEventAt`),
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
    payments: pay.results[0],
    paddleEnv: env.PADDLE_ENV === 'production' ? 'production' : 'sandbox',
  };
}

/** Newest words first, 50 at a time. q: "#123" (number), "@name" (username) or text inside a word. */
export async function adminWords(env: Env, url: URL) {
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
