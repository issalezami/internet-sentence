// The Internet Sentence — one Cloudflare Worker serves the site (./public) and the API (/api/*).
// Database: D1 (sentence-db). Cache: KV (sentence-cache). Payments: Paddle Billing.

import type { Env } from './env';
import { HttpError, json } from './http';
import { sharePage } from './share';
import { reconcile } from './payments';
import { wordRoutes } from './routes/words';
import { partnerRoutes } from './routes/partners';
import { paymentRoutes } from './routes/payments';
import { adminRoutes } from './routes/admin';

export type { Env } from './env';
export { Presence } from './presence';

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
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, url);
      const share = /^\/w\/(\d{1,12})$/.exec(url.pathname);
      if (share) return await sharePage(env, Number(share[1]), url);
      return env.ASSETS.fetch(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.codes ? { codes: e.codes } : {}) }, e.status);
      console.error(e);
      return json({ error: 'server', detail: String((e as Error)?.message ?? e).slice(0, 160) }, 500);
    }
  },

  // Every hour: unpaid orders older than a day are marked failed (keeps the table small and the rate limit fair).
  async scheduled(_c: ScheduledController, env: Env) {
    const cutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
    await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE status = 'created' AND created_at < ?1`).bind(cutoff).run();
    // The change log only serves readers a few minutes behind; a month is plenty.
    // Missed webhooks: ask Paddle for paid orders still waiting here (only with PADDLE_API_KEY set).
    try { console.log('reconcile', JSON.stringify(await reconcile(env))); } catch (e) { console.error('reconcile failed', e); }
    await env.DB.prepare(`DELETE FROM word_changes WHERE at < ?1`).bind(new Date(Date.now() - 30 * 86400_000).toISOString()).run();
  },
} satisfies ExportedHandler<Env>;
