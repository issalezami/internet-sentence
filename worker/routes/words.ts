// Public routes: config, free word, the sentence, stats, pages, overview, search.
import { TAIL_SIZE, newestWords, overview, refreshCaches, sentenceChunk, stats, totalWords } from '../cache';
import { FREE_PER_IP_PER_DAY, FREE_TIER, WORD_COLS, visitorCountry } from '../config';
import type { Env } from '../env';
import { HttpError, json, now, randomId, sha256 } from '../http';
import { parseWordInput } from '../moderation';
import { NEXT_PLAIN } from '../numbering';
import { REF_SQL, parseRef } from '../partners';
import { search } from '../search';
import { deviceCookie, deviceHash, freeUsed, readDevice, requireHuman } from '../security';

export async function wordRoutes(req: Request, env: Env, url: URL, path: string, method: string): Promise<Response | null> {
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
  return null;
}
