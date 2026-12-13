// Admin dashboard routes (password required).
import { adminSummary, adminWords } from '../admin';
import { forgetChunk, overviewMemo, refreshCaches } from '../cache';
import type { Env } from '../env';
import { HttpError, json, now } from '../http';
import { adminPartners, cleanInvite, createInvite, parseRef } from '../partners';
import { requireAdmin } from '../security';

export async function adminRoutes(req: Request, env: Env, url: URL, path: string, method: string): Promise<Response | null> {
  // ── Admin dashboard (/admin): every call needs the admin password (ADMIN_PAGE_PASSWORD, else ADMIN_TOKEN) ──
  if (path.startsWith('/admin/')) {
    await requireAdmin(env, req);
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
      return json({ slug, invite: await createInvite(env, slug) });
    }
    if (method === 'POST' && path === '/admin/invites') {
      const body = (await req.json().catch(() => ({}))) as { partner?: string };
      const slug = parseRef(body.partner);
      if (!slug || !(await env.DB.prepare(`SELECT 1 FROM partners WHERE slug = ?1`).bind(slug).first())) throw new HttpError(404, 'no_partner');
      return json({ invite: await createInvite(env, slug) });
    }
    if (method === 'POST' && path === '/admin/invites/revoke') {
      const body = (await req.json().catch(() => ({}))) as { code?: string };
      await env.DB.prepare(`UPDATE invites SET revoked = 1 WHERE code = ?1 AND used_at IS NULL`).bind(cleanInvite(body.code)).run();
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
      await refreshCaches(env);
      await forgetChunk(env, body.number as number);
      overviewMemo.clear();
      return json({ ok: true });
    }
  }

  return null;
}
