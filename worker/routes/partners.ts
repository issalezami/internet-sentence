// Public routes for partner visits and gift links.
import { refreshCaches } from '../cache';
import { visitorCountry } from '../config';
import type { Env } from '../env';
import { HttpError, json, now, randomId } from '../http';
import { parseWordInput } from '../moderation';
import { NEXT_PLAIN } from '../numbering';
import { cleanInvite, inviteProblem, parseRef } from '../partners';
import { limit, requireHuman } from '../security';

export async function partnerRoutes(req: Request, env: Env, url: URL, path: string, method: string): Promise<Response | null> {
  // A browser arrived through a partner's share link (sent once per browser).
  if (method === 'POST' && path === '/hit') {
    await limit(env.RL_WRITE, `hit:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`);
    const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const ref = parseRef(body.ref);
    if (ref) await env.DB.prepare(`UPDATE partners SET visits = visits + 1 WHERE slug = ?1`).bind(ref).run();
    return json({ ok: true });
  }

  // Gift link: can this code still be used?
  const giftCheck = /^\/invite\/([A-Za-z0-9-]{1,24})$/.exec(path);
  if (method === 'GET' && giftCheck) {
    await limit(env.RL_LOOKUP, `invite:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`);
    const code = cleanInvite(giftCheck[1]);
    const problem = await inviteProblem(env, code);
    if (problem) throw new HttpError(problem === 'invite_invalid' ? 404 : 410, problem);
    const inv = await env.DB.prepare(`SELECT expires_at FROM invites WHERE code = ?1`).bind(code).first<{ expires_at: string }>();
    return json({ ok: true, expiresAt: inv!.expires_at });
  }

  // Gift link: one free gold word. Takes the next ordinary place: milestone seats stay for paid gold words.
  if (method === 'POST' && path === '/invite/redeem') {
    await limit(env.RL_WRITE, `redeem:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`);
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) throw new HttpError(403, 'bad_origin');
    const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const code = cleanInvite(body.code);
    const input = parseWordInput({ ...body, tier: 10, country: visitorCountry(req) });
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    await requireHuman(env, body.turnstile, ip);
    const problem = await inviteProblem(env, code);
    if (problem) throw new HttpError(problem === 'invite_invalid' ? 404 : 410, problem);
    // One transaction: claim the code for this request (op), then add the word only for that claim.
    const stamp = now(), orderId = `invite_${code}`, op = randomId();
    await env.DB.batch([
      env.DB.prepare(`UPDATE invites SET used_at = ?2, op_id = ?3 WHERE code = ?1 AND used_at IS NULL AND revoked = 0 AND expires_at > ?2`).bind(code, stamp, op),
      env.DB.prepare(
        `INSERT OR IGNORE INTO words (number, order_id, word, tier, handle, country, lang, created_at, ref)
         SELECT ${NEXT_PLAIN}, ?2, ?3, 10, ?4, ?5, ?6, ?7, partner FROM invites WHERE code = ?1 AND op_id = ?8`
      ).bind(code, orderId, input.word, input.handle, input.country, input.lang, stamp, op),
      env.DB.prepare(`UPDATE invites SET word_number = (SELECT number FROM words WHERE order_id = ?2) WHERE code = ?1 AND op_id = ?3`).bind(code, orderId, op),
    ]);
    const row = await env.DB.prepare(`SELECT w.number FROM words AS w JOIN invites AS i ON i.code = ?1 AND i.op_id = ?2 WHERE w.order_id = ?3`)
      .bind(code, op, orderId).first<{ number: number }>();
    if (!row) throw new HttpError(410, (await inviteProblem(env, code)) ?? 'invite_used');
    const s = await refreshCaches(env);
    return json({ number: row.number, word: input.word, tier: 10, country: input.country, total: s.total, version: s.version });
  }
  return null;
}
