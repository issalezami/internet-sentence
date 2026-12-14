// The human check (Cloudflare Turnstile): a token from the page is checked with Cloudflare,
// and the answer must be for this site and for the action the page asked for.
import type { Env } from './env';
import { HttpError } from './http';

export const TURNSTILE_ACTION = 'add_word';   // set by the page when it draws the widget (public/app.js)

type Siteverify = { success?: boolean; 'error-codes'?: string[]; hostname?: string; action?: string };

/** Problems with Cloudflare's answer, or null when it is a pass for one of our hosts and the right action. */
export function siteverifyProblems(out: Siteverify, hosts: string[], action: string): string[] | null {
  if (out.success !== true) return out['error-codes']?.length ? out['error-codes'] : ['siteverify-failed'];
  if (!out.hostname || !hosts.includes(out.hostname)) return ['bad-hostname'];
  if (out.action !== action) return ['bad-action'];
  return null;
}

/** Our hosts: the site's address (with and without www) and local development. */
function hosts(env: Env) {
  const h: string[] = ['localhost', '127.0.0.1'];
  try { const site = new URL(env.SITE_URL).hostname; h.push(site, site.startsWith('www.') ? site.slice(4) : `www.${site}`); } catch {}
  return h;
}

/** Throws bot_check with the problem codes (e.g. invalid-input-secret, bad-hostname), so a failure can be told apart. */
export async function requireHuman(env: Env, token: unknown, ip: string) {
  if (!env.TURNSTILE_SECRET) {
    // Fail closed: a missing secret must not let bots write words. Only local development and tests,
    // which set TURNSTILE_OPTIONAL=1, run without the check.
    if (env.TURNSTILE_OPTIONAL === '1') return;
    console.error('TURNSTILE_SECRET is not set: free words and gifts are refused');
    throw new HttpError(503, 'bot_check_unavailable');
  }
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
  const out = (await r.json().catch(() => ({}))) as Siteverify;
  return siteverifyProblems(out, hosts(env), TURNSTILE_ACTION);
}

/**
 * Does Cloudflare accept our secret? A made-up token is sent: a valid secret answers "invalid-input-response"
 * (the token is wrong), an invalid one "invalid-input-secret". No word is written and nothing is spent.
 */
export async function turnstileSecretWorks(env: Env): Promise<boolean | null> {
  if (!env.TURNSTILE_SECRET) return null;
  try {
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET);
    form.append('response', 'health-check');
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const out = (await r.json()) as Siteverify;
    return !(out['error-codes'] ?? []).includes('invalid-input-secret');
  } catch { return null; }
}
