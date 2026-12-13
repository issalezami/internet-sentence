// Admin dashboard routes (password required).
import { adminSummary, adminWords } from '../admin';
import { refreshCaches } from '../cache';
import type { Env } from '../env';
import { HttpError, json, now, randomId, sha256 } from '../http';
import { adminPartners, cleanInvite, createInvite, parseRef } from '../partners';
import { turnstileSecretWorks } from '../turnstile';
import { adminLogin, audit, clearAdminCookie, configChecks, limit, requireAdmin } from '../security';

export async function adminRoutes(req: Request, env: Env, url: URL, path: string, method: string): Promise<Response | null> {
  // ── Admin dashboard (/admin): every call needs the admin password (ADMIN_PAGE_PASSWORD, else ADMIN_TOKEN) ──
  if (method === 'POST' && path === '/admin/login') {
    await limit(env.RL_WRITE, `login:${req.headers.get('cf-connecting-ip') ?? 'local'}`);
    return adminLogin(env, req, url);
  }
  if (path.startsWith('/admin/')) {
    const actor = await requireAdmin(env, req, url);
    if (method === 'POST' && path === '/admin/logout') {
      if (actor.sessionHash) await env.DB.prepare(`UPDATE admin_sessions SET revoked_at = ?2 WHERE id_hash = ?1`).bind(actor.sessionHash, now()).run();
      await audit(env, actor, 'logout');
      return json({ ok: true }, 200, { 'set-cookie': clearAdminCookie() });
    }
    if (method === 'GET' && path === '/admin/audit') {
      const r = await env.DB.prepare(`SELECT at, action, target, detail, via FROM admin_audit ORDER BY id DESC LIMIT 200`).all();
      return json({ entries: r.results });
    }
    // A new CSRF token for this session (e.g. the dashboard opened in a new tab). Safe as a GET: the cookie is
    // SameSite=Strict and the reply has no CORS headers, so another site can neither send nor read it.
    if (method === 'GET' && path === '/admin/csrf') {
      if (!actor.sessionHash) throw new HttpError(400, 'no_session');
      const csrf = randomId();
      await env.DB.prepare(`UPDATE admin_sessions SET csrf_hash = ?2 WHERE id_hash = ?1`).bind(actor.sessionHash, await sha256(csrf)).run();
      return json({ csrf });
    }
    if (method === 'GET' && path === '/admin/health') {
      const checks = configChecks(env);
      const works = await turnstileSecretWorks(env);
      if (works === false) checks.push({ key: 'TURNSTILE_SECRET_VALID', ok: false, note: 'Cloudflare rejects the Turnstile secret' });
      if (works === true) checks.push({ key: 'TURNSTILE_SECRET_VALID', ok: true, note: 'Cloudflare accepts the Turnstile secret' });
      return json({ checks });
    }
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
      const invite = await createInvite(env, slug);
      await audit(env, actor, 'partner_create', slug, name);
      await audit(env, actor, 'invite_create', invite.code, slug);
      return json({ slug, invite });
    }
    if (method === 'POST' && path === '/admin/invites') {
      const body = (await req.json().catch(() => ({}))) as { partner?: string };
      const slug = parseRef(body.partner);
      if (!slug || !(await env.DB.prepare(`SELECT 1 FROM partners WHERE slug = ?1`).bind(slug).first())) throw new HttpError(404, 'no_partner');
      const invite = await createInvite(env, slug);
      await audit(env, actor, 'invite_create', invite.code, slug);
      return json({ invite });
    }
    if (method === 'POST' && path === '/admin/invites/revoke') {
      const body = (await req.json().catch(() => ({}))) as { code?: string };
      const code = cleanInvite(body.code);
      const r = await env.DB.prepare(`UPDATE invites SET revoked = 1 WHERE code = ?1 AND used_at IS NULL`).bind(code).run();
      if (r.meta.changes) await audit(env, actor, 'invite_revoke', code);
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
      await audit(env, actor, restore ? 'restore' : 'hide', body.number as number);
      await refreshCaches(env);
      return json({ ok: true });
    }
  }

  return null;
}
