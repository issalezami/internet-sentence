// The Internet Sentence — one Cloudflare Worker serves the site (./public) and the API (/api/*).
// Database: D1 (sentence-db). Cache: KV (sentence-cache). Payments: Creem (merchant of record).

import type { Env } from './env';
import { HttpError, json, randomId } from './http';
import { sharePage } from './share';
import { reconcile } from './payments';
import { wordRoutes } from './routes/words';
import { partnerRoutes } from './routes/partners';
import { paymentRoutes } from './routes/payments';
import { adminRoutes } from './routes/admin';

export type { Env } from './env';
export { Presence } from './presence';

// What we keep and for how long (docs/OPERATIONS.md). Network hashes only serve short rate limits.
async function retention(env: Env) {
  const ago = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM word_changes WHERE at < ?1`).bind(ago(30)),
    env.DB.prepare(`UPDATE free_claims SET ip_hash = '' WHERE ip_hash <> '' AND created_at < ?1`).bind(ago(7)),
    env.DB.prepare(`UPDATE orders SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < ?1`).bind(ago(30)),
    env.DB.prepare(`DELETE FROM admin_sessions WHERE expires_at < ?1`).bind(ago(7)),
    env.DB.prepare(`DELETE FROM admin_audit WHERE at < ?1`).bind(ago(365)),
  ]);
}

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/^\/api/, '');
  const method = req.method;
  for (const handle of [wordRoutes, partnerRoutes, paymentRoutes, adminRoutes]) {
    const res = await handle(req, env, url, path, method);
    if (res) return res;
  }
  throw new HttpError(404, 'not_found');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // Plain http goes to https (Cloudflare's "Always Use HTTPS" does the same for the static pages).
    if (url.protocol === 'http:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, url);
      const share = /^\/w\/(\d{1,12})$/.exec(url.pathname);
      if (share) return await sharePage(env, Number(share[1]), url);
      return env.ASSETS.fetch(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.codes ? { codes: e.codes } : {}) }, e.status);
      // The reply says only "server" and a trace id; the details go to the Worker's logs under that id.
      const trace = randomId().slice(0, 16);
      console.error(JSON.stringify({ trace, path: url.pathname, error: String((e as Error)?.stack ?? e).slice(0, 2000) }));
      return json({ error: 'server', trace }, 500, { 'x-trace-id': trace });
    }
  },

  // Every hour: unpaid orders older than a day are marked failed (keeps the table small and the rate limit fair).
  async scheduled(_c: ScheduledController, env: Env) {
    const cutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
    await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE status = 'created' AND created_at < ?1`).bind(cutoff).run();
    // The change log only serves readers a few minutes behind; a month is plenty.
    // Missed webhooks: ask Creem about the checkouts of orders still waiting here.
    try { console.log('reconcile', JSON.stringify(await reconcile(env))); } catch (e) { console.error('reconcile failed', e); }
    await retention(env);
  },
} satisfies ExportedHandler<Env>;
