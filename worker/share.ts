// /w/123 share pages.
import { WORD_COLS } from './config';
import type { Env } from './env';
import { escapeHtml } from './http';

/** /w/123 — the link people share. Social apps read these tags to build the preview card. */
export async function sharePage(env: Env, n: number, url: URL): Promise<Response> {
  const w = await env.DB.prepare(`SELECT ${WORD_COLS} FROM words WHERE number = ?1 AND hidden = 0`).bind(n).first<{ number: number; word: string }>();
  if (!w) return Response.redirect(new URL('/sentence', url).toString(), 302);
  const site = env.SITE_URL || url.origin;
  const title = escapeHtml(`Word #${w.number.toLocaleString('en-US')}: “${w.word}” — The Internet Sentence`);
  const desc = 'The whole world is writing one sentence. Add your word — it’s free.';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="description" content="${desc}"><meta name="robots" content="noindex,follow"><link rel="canonical" href="${site}/sentence">
<meta property="og:type" content="website"><meta property="og:site_name" content="The Internet Sentence"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="${site}/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="The whole world is writing one sentence"><meta property="og:url" content="${site}/w/${w.number}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${desc}"><meta name="twitter:image" content="${site}/og.png"><meta name="twitter:image:alt" content="The whole world is writing one sentence">
<meta http-equiv="refresh" content="0; url=/sentence#${w.number}"></head><body style="background:#16140F;color:#F1EADB;font-family:system-ui">
<p><a href="/sentence#${w.number}" style="color:#F2C14E">${title}</a></p></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', 'x-robots-tag': 'noindex, follow',
    // No scripts on this page at all; it only redirects to the sentence.
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' } });
}
