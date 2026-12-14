// Security: admin sessions (HttpOnly, short, revocable), CSRF, audit log, short errors with a trace id,
// per-operation rate limits, configuration checks.
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from 'cloudflare:test';
import { SITE, ADMIN, api, browser, json, resetSentence, seedWords, sql } from './helpers';

async function login(password = 'test-admin-password', ip = '198.51.100.7') {
  return SELF.fetch(`${SITE}/api/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, 'cf-connecting-ip': ip }, body: JSON.stringify({ password }),
  });
}
function session(r: Response) {
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  return r.json<any>().then((b) => ({ cookie, csrf: b.csrf as string }));
}
const adminFetch = (path: string, s: { cookie: string; csrf?: string }, init: RequestInit = {}) =>
  SELF.fetch(SITE + path, { ...init, headers: { cookie: s.cookie, origin: SITE, 'content-type': 'application/json', ...(s.csrf ? { 'x-csrf': s.csrf } : {}), ...(init.headers ?? {}) } });

beforeEach(() => resetSentence(0));

describe('admin session', () => {
  it('logs in with the password and sets an HttpOnly, Secure, SameSite=Strict cookie', async () => {
    const r = await login();
    expect(r.status).toBe(200);
    const c = r.headers.get('set-cookie') ?? '';
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/Secure/);
    expect(c).toMatch(/SameSite=Strict/);
    expect(c).toMatch(/Max-Age=\d+/);
    const s = await session(r);
    expect((await adminFetch('/api/admin/summary', s)).status).toBe(200);
  });

  it('refuses a wrong password and records the attempt', async () => {
    expect((await login('wrong-password-123')).status).toBe(401);
    const rows = await sql(`SELECT action FROM admin_audit ORDER BY at DESC LIMIT 1`);
    expect(rows[0].action).toBe('login_failed');
  });

  it('a change without the CSRF token is refused', async () => {
    await seedWords([{ number: 2 }]);
    const s = await session(await login());
    const r = await adminFetch('/api/admin/hide', { cookie: s.cookie }, { method: 'POST', body: JSON.stringify({ number: 2 }) });
    expect(r.status).toBe(403);
    expect((await sql(`SELECT hidden FROM words WHERE number = 2`))[0].hidden).toBe(0);
  });

  it('a change from another site is refused even with the token', async () => {
    await seedWords([{ number: 2 }]);
    const s = await session(await login());
    const r = await adminFetch('/api/admin/hide', s, { method: 'POST', body: JSON.stringify({ number: 2 }), headers: { origin: 'https://evil.example' } });
    expect(r.status).toBe(403);
  });

  it('hiding a word is written to the audit log', async () => {
    await seedWords([{ number: 2 }]);
    const s = await session(await login());
    expect((await adminFetch('/api/admin/hide', s, { method: 'POST', body: JSON.stringify({ number: 2 }) })).status).toBe(200);
    const rows = await sql(`SELECT action, target FROM admin_audit WHERE action = 'hide'`);
    expect(rows).toEqual([{ action: 'hide', target: '2' }]);
    const audit = await json(adminFetch('/api/admin/audit', s));
    expect(audit.entries.some((e: any) => e.action === 'hide')).toBe(true);
  });

  it('logout revokes the session at once', async () => {
    const s = await session(await login());
    expect((await adminFetch('/api/admin/logout', s, { method: 'POST' })).status).toBe(200);
    expect((await adminFetch('/api/admin/summary', s)).status).toBe(401);
  });

  it('an expired session is refused', async () => {
    const s = await session(await login());
    await env.DB.prepare(`UPDATE admin_sessions SET expires_at = '2000-01-01T00:00:00Z'`).run();
    expect((await adminFetch('/api/admin/summary', s)).status).toBe(401);
  });
});

describe('errors', () => {
  it('a server error says only "server" and a trace id, never the inner message', async () => {
    await env.DB.prepare(`DROP TRIGGER IF EXISTS test_boom`).run();
    await env.DB.prepare(`CREATE TRIGGER test_boom BEFORE INSERT ON words WHEN NEW.word = 'boom' BEGIN SELECT RAISE(ABORT, 'secret inner detail'); END`).run();
    const b = await browser();
    const r = await b.post('/api/free', { word: 'boom' });
    await env.DB.prepare(`DROP TRIGGER test_boom`).run();
    expect(r.status).toBe(500);
    const body = await r.text();
    expect(body).not.toContain('secret inner detail');
    const j = JSON.parse(body);
    expect(j.error).toBe('server');
    expect(j.trace).toMatch(/^[0-9a-f]{16}$/);
    expect(r.headers.get('x-trace-id')).toBe(j.trace);
  });
});

describe('rate limits', () => {
  it('too many gift-link checks from one address are slowed down', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 40; i++) statuses.push((await api.get('/api/invite/ABCDE-FGHJK', { 'cf-connecting-ip': '192.0.2.50' })).status);
    expect(statuses).toContain(429);
  });
});

describe('configuration check', () => {
  it('tells the admin which settings are missing or weak, without showing any value', async () => {
    const s = await session(await login());
    const r = await json(adminFetch('/api/admin/health', s));
    expect(r.checks.find((c: any) => c.key === 'TURNSTILE_SECRET').ok).toBe(false);
    expect(r.checks.find((c: any) => c.key === 'IP_SALT')).toBeTruthy();
    expect(r.checks.some((c: any) => c.key.startsWith('CREEM'))).toBe(false);
    expect(JSON.stringify(r)).not.toContain('test-ip-salt');
    expect(JSON.stringify(r)).not.toContain('test-admin-password');
  });
});

describe('hardening (security review, Dec 2026)', () => {
  it('plain http is sent to https', async () => {
    const r = await SELF.fetch('http://theinternetsentence.xyz/api/stats?x=1', { redirect: 'manual' });
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('https://theinternetsentence.xyz/api/stats?x=1');
  });

  it('an "Origin: null" request is refused cleanly, not answered with a server error', async () => {
    for (const path of ['/api/free', '/api/invite/redeem', '/api/admin/login']) {
      const r = await SELF.fetch(SITE + path, { method: 'POST', headers: { origin: 'null', 'content-type': 'application/json' }, body: '{}' });
      expect(r.status, path).toBe(403);
    }
  });

  it('oversized bodies are refused before they are read', async () => {
    const big = JSON.stringify({ word: 'x', pad: 'a'.repeat(70_000) });
    for (const path of ['/api/free', '/api/invite/redeem', '/api/csp-report', '/api/hit']) {
      const r = await SELF.fetch(SITE + path, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: big });
      expect(r.status, path).toBe(413);
    }
  });

  it('the live counter only accepts this site\'s pages', async () => {
    const r = await SELF.fetch(`${SITE}/api/online`, { headers: { upgrade: 'websocket', origin: 'https://evil.example' } });
    expect(r.status).toBe(403);
  });
});

describe('response headers', () => {
  it('API replies are never sniffed as another type and carry no CORS permission', async () => {
    const r = await SELF.fetch(`${SITE}/api/stats`, { headers: { origin: 'https://evil.example' } });
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });
  it('the /w/ share page may run no scripts', async () => {
    await seedWords([{ number: 1, word: 'peace' }]);
    const r = await SELF.fetch(`${SITE}/w/1`);
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
  });
});
