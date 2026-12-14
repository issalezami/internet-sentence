// Small shared helpers: errors, JSON replies, hashing, time.

// ───────────── helpers ─────────────
export class HttpError extends Error {
  constructor(public status: number, msg: string, public codes?: string[]) { super(msg); }
}
export const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
export const enc = new TextEncoder();
export const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const now = () => new Date().toISOString();
export const randomId = () => hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
export function safeEqual(a: string, b: string) {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ───────── requests from this site, and body size ─────────
/**
 * Refuses a request sent from another site's page. Browsers send Origin on every cross-site POST and on
 * WebSockets; `required` also refuses requests without one. "null" and malformed values count as foreign.
 */
export function checkOrigin(req: Request, url: URL, required = false) {
  const origin = req.headers.get('origin');
  if (!origin) { if (required) throw new HttpError(403, 'bad_origin'); return; }
  let host = '';
  try { host = new URL(origin).host; } catch { /* "null" or garbage */ }
  if (host !== url.host) throw new HttpError(403, 'bad_origin');
}

/** Largest body we read: words, names and admin forms are tiny; Creem's webhook is a few KB. */
export const MAX_BODY = 16 * 1024;
export const MAX_WEBHOOK_BODY = 64 * 1024;

/** Reads the body as text, refusing (413) anything over `max` bytes before it is all in memory. */
export async function readText(req: Request, max = MAX_BODY): Promise<string> {
  if (Number(req.headers.get('content-length') ?? 0) > max) throw new HttpError(413, 'too_large');
  if (!req.body) return '';
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); throw new HttpError(413, 'too_large'); }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}

/** The body as JSON, or null when it is empty or not JSON. Size limit as readText. */
export async function readJson(req: Request, max = MAX_BODY): Promise<unknown> {
  const text = await readText(req, max);
  try { return JSON.parse(text); } catch { return null; }
}
