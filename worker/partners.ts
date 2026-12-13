// Partners, share-link refs and gift links.
import type { Env } from './env';
import { HttpError, now } from './http';

/** A partner's share-link slug, if the browser sent a well-formed one. Unknown slugs are dropped in SQL. */
export function parseRef(raw: unknown): string | null {
  return typeof raw === 'string' && /^[a-z0-9_-]{1,32}$/.test(raw) ? raw : null;
}
/** Partner slug as stored: the slug if that partner exists, else NULL. */
export const REF_SQL = (param: string) => `(SELECT slug FROM partners WHERE slug = ${param})`;

export const INVITE_DAYS = 10;
export const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I/L
export function newInviteCode() {
  const b = crypto.getRandomValues(new Uint8Array(10));
  return [...b].map((x) => INVITE_ALPHABET[x % INVITE_ALPHABET.length]).join('');
}
export const cleanInvite = (raw: unknown) => (typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');

/** Why a gift link can't be used (or null if it can). */
export async function inviteProblem(env: Env, code: string): Promise<string | null> {
  if (code.length !== 10) return 'invite_invalid';
  const inv = await env.DB.prepare(`SELECT used_at, revoked, expires_at FROM invites WHERE code = ?1`).bind(code).first<{ used_at: string | null; revoked: number; expires_at: string }>();
  if (!inv || inv.revoked) return 'invite_invalid';
  if (inv.used_at) return 'invite_used';
  if (inv.expires_at <= now()) return 'invite_expired';
  return null;
}


export async function createInvite(env: Env, partner: string) {
  const t = now(), expires = new Date(Date.now() + INVITE_DAYS * 86400_000).toISOString();
  for (let i = 0; i < 5; i++) {
    const code = newInviteCode();
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO invites (code, partner, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)`).bind(code, partner, t, expires).run();
    if (r.meta.changes) return { code, expiresAt: expires };
  }
  throw new HttpError(500, 'no_code');
}

/** Each partner: visits through the share link, words and paid sales they brought, and their gift links. */
export async function adminPartners(env: Env) {
  const [partners, invites] = await env.DB.batch([
    env.DB.prepare(`SELECT p.slug, p.name, p.created_at, p.visits,
        (SELECT COUNT(*) FROM words WHERE ref = p.slug AND hidden = 0 AND order_id NOT LIKE 'invite_%') AS words,
        (SELECT COUNT(*) FROM orders WHERE ref = p.slug AND status = 'completed' AND paddle_txn_id IS NOT NULL AND refunded_at IS NULL) AS sales,
        (SELECT COALESCE(SUM(tier), 0) FROM orders WHERE ref = p.slug AND status = 'completed' AND paddle_txn_id IS NOT NULL AND refunded_at IS NULL) AS usd
      FROM partners AS p ORDER BY p.created_at DESC`),
    env.DB.prepare(`SELECT i.code, i.partner, i.created_at, i.expires_at, i.used_at, i.revoked, i.word_number, w.word
      FROM invites AS i LEFT JOIN words AS w ON w.number = i.word_number ORDER BY i.created_at DESC`),
  ]);
  return { partners: partners.results, invites: invites.results, now: now() };
}
