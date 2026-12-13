// Devices, the human check (Turnstile) and the admin password.
import { DEVICE_COOKIE } from './config';
import type { Env } from './env';
import { HttpError, json, now, randomId, safeEqual, sha256 } from './http';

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
export { requireHuman } from './turnstile';

// ───────── rate limits ─────────
/** Per-address limits on an operation (Workers Rate Limiting bindings in wrangler.jsonc). No binding: no limit. */
export async function limit(binding: RateLimit | undefined, key: string) {
  if (!binding) return;
  const { success } = await binding.limit({ key });
  if (!success) throw new HttpError(429, 'too_many_requests');
}

// ───────── admin ─────────
// The dashboard logs in once with the password and then uses a session cookie: HttpOnly (page scripts
// cannot read it), Secure, SameSite=Strict, 2 hours, revocable. Changes also need the CSRF token returned
// at login, sent back in the x-csrf header, and must come from this site (Origin).
// A Bearer password still works for scripts (no cookie, so no CSRF risk); both count failed attempts.
export const ADMIN_MAX_FAILS = 8;            // wrong passwords allowed per address…
export const ADMIN_LOCK_SECONDS = 15 * 60;   // …in this window, then that address is locked out
export const ADMIN_SESSION_SECONDS = 2 * 3600;
export const ADMIN_COOKIE = '__Host-adm';
export type AdminActor = { via: 'session' | 'token'; ipHash: string; sessionHash?: string };

const ipHashOf = async (env: Env, req: Request) =>
  (await sha256(`${env.IP_SALT ?? ''}:admin:${req.headers.get('cf-connecting-ip') ?? 'local'}`)).slice(0, 32);
const adminPassword = (env: Env) => env.ADMIN_PAGE_PASSWORD || env.ADMIN_TOKEN || '';

async function failCount(env: Env, ipHash: string) {
  try { return Number(await env.CACHE.get(`adminfail:${ipHash}`)) || 0; } catch { return 0; }
}
async function countFail(env: Env, ipHash: string, fails: number) {
  try { await env.CACHE.put(`adminfail:${ipHash}`, String(fails + 1), { expirationTtl: ADMIN_LOCK_SECONDS }); } catch { /* ignore */ }
}

export async function audit(env: Env, actor: { via?: string; ipHash?: string } | null, action: string, target?: string | number | null, detail?: string | null) {
  try {
    await env.DB.prepare(`INSERT INTO admin_audit (at, action, target, detail, via, ip_hash) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
      .bind(now(), action, target === undefined || target === null ? null : String(target), detail ?? null, actor?.via ?? null, actor?.ipHash ?? null).run();
  } catch (e) { console.error('audit not written', action, e); }
}

/** POST /api/admin/login: password → session cookie + CSRF token. */
export async function adminLogin(env: Env, req: Request, url: URL): Promise<Response> {
  const ipHash = await ipHashOf(env, req);
  const fails = await failCount(env, ipHash);
  if (fails >= ADMIN_MAX_FAILS) throw new HttpError(429, 'locked');
  const origin = req.headers.get('origin');
  if (!origin || new URL(origin).host !== url.host) throw new HttpError(403, 'bad_origin');
  const body = (await req.json().catch(() => ({}))) as { password?: unknown };
  const pw = adminPassword(env);
  if (pw.length < 12) throw new HttpError(401, 'admin_not_configured');
  if (typeof body.password !== 'string' || !safeEqual(body.password, pw)) {
    await countFail(env, ipHash, fails);
    await audit(env, { ipHash }, 'login_failed');
    throw new HttpError(401, 'unauthorized');
  }
  const sid = randomId() + randomId(), csrf = randomId();
  const expires = new Date(Date.now() + ADMIN_SESSION_SECONDS * 1000).toISOString();
  await env.DB.prepare(`INSERT INTO admin_sessions (id_hash, csrf_hash, created_at, expires_at, ip_hash) VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(await sha256(sid), await sha256(csrf), now(), expires, ipHash).run();
  await audit(env, { via: 'session', ipHash }, 'login');
  return json({ csrf, expiresAt: expires }, 200, {
    'set-cookie': `${ADMIN_COOKIE}=${sid}; Path=/; Max-Age=${ADMIN_SESSION_SECONDS}; HttpOnly; Secure; SameSite=Strict`,
  });
}

export function clearAdminCookie() {
  return `${ADMIN_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

/** Every admin call. Changes (anything but GET) also need the CSRF token and this site's Origin. */
export async function requireAdmin(env: Env, req: Request, url: URL): Promise<AdminActor> {
  const ipHash = await ipHashOf(env, req);
  const write = req.method !== 'GET';
  const sid = (req.headers.get('cookie') ?? '').match(/(?:^|;\s*)__Host-adm=([a-f0-9]{64})/)?.[1];
  if (sid) {
    const sessionHash = await sha256(sid);
    const s = await env.DB.prepare(`SELECT csrf_hash FROM admin_sessions WHERE id_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2`)
      .bind(sessionHash, now()).first<{ csrf_hash: string }>();
    if (!s) throw new HttpError(401, 'session_expired');
    if (write) {
      const origin = req.headers.get('origin');
      if (!origin || new URL(origin).host !== url.host) throw new HttpError(403, 'bad_origin');
      const csrf = req.headers.get('x-csrf') ?? '';
      if (!csrf || !safeEqual(await sha256(csrf), s.csrf_hash)) throw new HttpError(403, 'bad_csrf');
    }
    return { via: 'session', ipHash, sessionHash };
  }
  const fails = await failCount(env, ipHash);
  if (fails >= ADMIN_MAX_FAILS) throw new HttpError(429, 'locked');
  const token = adminPassword(env);
  // A short password is treated as not set: the dashboard stays closed until a strong one is configured.
  if (token.length < 12 || !safeEqual(req.headers.get('authorization') ?? '', `Bearer ${token}`)) {
    await countFail(env, ipHash, fails);
    throw new HttpError(401, token.length < 12 ? 'admin_not_configured' : 'unauthorized');
  }
  return { via: 'token', ipHash };
}

/** Which settings are missing or weak. Names and yes/no only: never a value. */
export function configChecks(env: Env) {
  const set = (v: unknown) => typeof v === 'string' && v.length > 0;
  return [
    { key: 'TURNSTILE_SECRET', ok: set(env.TURNSTILE_SECRET), note: 'Secret: the human check for free words and gifts' },
    { key: 'TURNSTILE_SITE_KEY', ok: set(env.TURNSTILE_SITE_KEY), note: 'Text: public key of the Turnstile widget' },
    { key: 'PADDLE_WEBHOOK_SECRET', ok: set(env.PADDLE_WEBHOOK_SECRET), note: 'Secret: signs Paddle webhooks' },
    { key: 'PADDLE_CLIENT_TOKEN', ok: set(env.PADDLE_CLIENT_TOKEN), note: 'Text: opens the checkout' },
    { key: 'PADDLE_PRICE_5', ok: set(env.PADDLE_PRICE_5), note: 'Text: price id of the big word' },
    { key: 'PADDLE_PRICE_10', ok: set(env.PADDLE_PRICE_10), note: 'Text: price id of the gold word' },
    { key: 'PADDLE_ENV', ok: env.PADDLE_ENV === 'production', note: 'production for real payments' },
    { key: 'PADDLE_API_KEY', ok: set(env.PADDLE_API_KEY), optional: true, note: 'Secret, optional: hourly check for missed webhooks' },
    { key: 'IP_SALT', ok: set(env.IP_SALT) && env.IP_SALT!.length >= 32, note: 'Secret: 32+ random characters' },
    { key: 'ADMIN_PAGE_PASSWORD', ok: set(env.ADMIN_PAGE_PASSWORD) && env.ADMIN_PAGE_PASSWORD!.length >= 16, note: 'Secret: 16+ characters' },
    { key: 'ADMIN_TOKEN', ok: !set(env.ADMIN_TOKEN), note: 'old name: delete it once ADMIN_PAGE_PASSWORD is set' },
    { key: 'RL_WRITE', ok: !!env.RL_WRITE, note: 'rate limit binding for writes' },
    { key: 'RL_LOOKUP', ok: !!env.RL_LOOKUP, note: 'rate limit binding for lookups' },
  ];
}
