// Devices, the human check (Turnstile) and the admin password.
import { DEVICE_COOKIE } from './config';
import type { Env } from './env';
import { HttpError, randomId, safeEqual, sha256 } from './http';

// ───────────── devices & bot check ─────────────
// A random ID in an HttpOnly cookie identifies "this device" for the free word. We store only a
// salted hash of it. Clearing cookies or using private browsing gets around it, so the per-network
// daily limit and Turnstile are what actually stop floods.
export function readDevice(req: Request): { id: string; known: boolean } {
  const m = (req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${DEVICE_COOKIE}=([a-f0-9]{32})`));
  return m ? { id: m[1], known: true } : { id: randomId(), known: false };
}
export function deviceCookie(id: string, url: URL) {
  return `${DEVICE_COOKIE}=${id}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`;
}
export const deviceHash = async (env: Env, id: string) => (await sha256(`${env.IP_SALT ?? ''}:device:${id}`)).slice(0, 40);
export async function freeUsed(env: Env, id: string) {
  return !!(await env.DB.prepare(`SELECT 1 FROM free_claims WHERE device_hash = ?1`).bind(await deviceHash(env, id)).first());
}
/** Throws bot_check with Cloudflare's error codes (e.g. invalid-input-secret), so a failure can be told apart. */
export async function requireHuman(env: Env, token: unknown, ip: string) {
  if (!env.TURNSTILE_SECRET) return;
  const codes = await turnstileErrors(env, token, ip);
  if (codes) { console.warn('turnstile failed', codes); throw new HttpError(403, 'bot_check', codes); }
}
export async function turnstileErrors(env: Env, token: unknown, ip: string): Promise<string[] | null> {
  if (typeof token !== 'string' || !token || token.length > 2048) return ['missing-input-response'];
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET!);
  form.append('response', token);
  form.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const out = (await r.json().catch(() => ({}))) as { success?: boolean; 'error-codes'?: string[]; hostname?: string };
  return out.success === true ? null : [...(out['error-codes'] ?? ['siteverify-' + r.status]), ...(out.hostname ? ['host:' + out.hostname] : [])];
}

// ───────── admin ─────────
export const ADMIN_MAX_FAILS = 8;            // wrong passwords allowed per address…
export const ADMIN_LOCK_SECONDS = 15 * 60;   // …in this window, then that address is locked out
export async function requireAdmin(env: Env, req: Request) {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  const key = `adminfail:${(await sha256(`${env.IP_SALT ?? ''}:admin:${ip}`)).slice(0, 32)}`;
  let fails = 0;
  try { fails = Number(await env.CACHE.get(key)) || 0; } catch { /* KV unavailable: still check the password */ }
  if (fails >= ADMIN_MAX_FAILS) throw new HttpError(429, 'locked');
  const token = env.ADMIN_PAGE_PASSWORD || env.ADMIN_TOKEN || '';
  // A short password is treated as not set: the dashboard stays closed until a strong one is configured.
  if (token.length < 12 || !safeEqual(req.headers.get('authorization') ?? '', `Bearer ${token}`)) {
    try { await env.CACHE.put(key, String(fails + 1), { expirationTtl: ADMIN_LOCK_SECONDS }); } catch { /* ignore */ }
    throw new HttpError(401, token.length < 12 ? 'admin_not_configured' : 'unauthorized');
  }
}
