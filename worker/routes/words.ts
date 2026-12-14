// Public routes: config, free word, the sentence, stats, pages, overview, search.
import { changesSince, current, nextNumber, overview, refreshCaches, sentenceChunk, stats } from '../cache';
import { FREE_PER_IP_PER_DAY, FREE_TIER, WORD_COLS, visitorCountry } from '../config';
import type { Env } from '../env';
import { HttpError, checkOrigin, json, now, randomId, readJson, readText, sha256 } from '../http';
import { parseWordInput } from '../moderation';
import { NEXT_PLAIN } from '../numbering';
import { REF_SQL, parseRef } from '../partners';
import { search } from '../search';
import { paymentsReady } from '../payments';
import { deviceCookie, deviceHash, freeUsed, limit, readDevice, requireHuman } from '../security';

export async function wordRoutes(req: Request, env: Env, url: URL, path: string, method: string): Promise<Response | null> {
  if (method === 'GET' && path === '/online') {
    if (req.headers.get('upgrade') !== 'websocket') throw new HttpError(426, 'websocket_only');
    // Only this site's pages may join the counter (other sites could otherwise inflate it), a few times a minute.
    checkOrigin(req, url, true);
    await limit(env.RL_LOOKUP, `ws:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`);
    return env.PRESENCE.get(env.PRESENCE.idFromName('global')).fetch(req);
  }

  if (method === 'GET' && path === '/config') {
    const dev = readDevice(req);
    return json({
      payments: paymentsReady(env),
      turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
      freeUsed: dev.known ? await freeUsed(env, dev.id) : false,
      siteUrl: env.SITE_URL || url.origin,
      contactEmail: env.CONTACT_EMAIL || null,
      country: visitorCountry(req),
    }, 200, dev.known ? {} : { 'set-cookie': deviceCookie(dev.id, url) });
  }
  // A free normal word: one per device, a few per network per day, and a human check.
  if (method === 'POST' && path === '/free') {
    await limit(env.RL_WRITE, `free:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`);
    checkOrigin(req, url);
    const body = ((await readJson(req)) ?? {}) as Record<string, unknown>;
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

    // One transaction: claim the device for this request (op), then write the word only for that claim.
    // The primary key makes "one per device" hold even if two requests race; if the word fails, the claim
    // is rolled back with it and the device can try again.
    const op = `free_${randomId()}`, t = now();
    const [claim] = await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO free_claims (device_hash, ip_hash, created_at, op_id) VALUES (?1, ?2, ?3, ?4)`).bind(devHash, ipHash, t, op),
      env.DB.prepare(
        `INSERT INTO words (number, order_id, word, tier, handle, country, lang, created_at, ref)
         SELECT ${NEXT_PLAIN}, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ${REF_SQL('?8')} WHERE EXISTS (SELECT 1 FROM free_claims WHERE op_id = ?1)`
      ).bind(op, input.word, FREE_TIER, input.handle, input.country, input.lang, t, parseRef(body.ref)),
      env.DB.prepare(`UPDATE free_claims SET word_number = (SELECT number FROM words WHERE order_id = ?1) WHERE op_id = ?1`).bind(op),
    ]);
    if (!claim.meta.changes) throw new HttpError(409, 'free_used');
    const row = await env.DB.prepare(`SELECT number FROM words WHERE order_id = ?1`).bind(op).first<{ number: number }>();
    const s = await refreshCaches(env);
    return json({ number: row!.number, word: input.word, tier: FREE_TIER, country: input.country, total: s.total, version: s.version });
  }

  if (method === 'GET' && path === '/sentence') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 40, 1), 200);
    // Live updates: what changed after the version this page last saw.
    const since = url.searchParams.get('since');
    if (since !== null) return json(await changesSince(env, Number(since) || 0, limit, Number(url.searchParams.get('want')) || 0));
    const s = await current(env);
    // Pages still open on the old script poll with ?after=<last number>.
    const after = Number(url.searchParams.get('after')) || 0;
    if (after) {
      const newestNo = s.newest.at(-1)?.number ?? 0;
      if (after >= newestNo) return json({ words: [] }); // the common case: nothing new
      if (s.newest.length && after >= s.newest[0].number - 1) {
        return json({ words: s.newest.filter((w) => w.number > after).slice(0, limit) });
      }
      const r = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE hidden = 0 AND number > ?1 ORDER BY number ASC LIMIT ?2`).bind(after, limit).all();
      return json({ words: r.results });
    }
    return json({ words: s.newest.slice(-limit), total: s.total, version: s.version, next: nextNumber(s) });
  }

  // Content-Security-Policy-Report-Only (public/_headers): what the policy would have blocked, for the logs.
  if (method === 'POST' && path === '/csp-report') {
    await limit(env.RL_LOOKUP, `csp:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`);
    const text = await readText(req, 8 * 1024);
    console.warn('csp-report', text);
    return new Response(null, { status: 204 });
  }

  if (method === 'GET' && path === '/stats') return json(await stats(env));

  const ch = path.match(/^\/chunk\/(\d{1,6})$/);
  if (method === 'GET' && ch) {
    const body = await sentenceChunk(env, Number(ch[1]));
    // A full page asked for by its current version never changes at that address: the browser and
    // Cloudflare may keep it for a day. Without a version: 5 minutes. The growing last page: never.
    const asked = url.searchParams.get('v');
    const cache: Record<string, string> = !body.full ? {} : asked !== null && Number(asked) === body.v
      ? { 'cache-control': 'public, max-age=86400, immutable' } : { 'cache-control': 'public, max-age=300' };
    return json(body, 200, cache);
  }
  if (method === 'GET' && path === '/overview') {
    return json(await overview(env, (url.searchParams.get('cc') ?? '').toUpperCase()));
  }
  if (method === 'GET' && path === '/search') {
    await limit(env.RL_LOOKUP, `search:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`);
    return json(await search(env, url.searchParams.get('q') ?? '', (url.searchParams.get('cc') ?? '').toUpperCase()));
  }
  return null;
}
