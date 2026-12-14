// Bindings and settings the Worker receives from Cloudflare.
import type { Presence } from './presence';

export interface Env {
  PRESENCE: DurableObjectNamespace<Presence>; // live "online now" counter
  DB: D1Database;
  CACHE: KVNamespace;
  ASSETS: Fetcher;
  SITE_URL: string;
  CONTACT_EMAIL?: string; // Text variable: shown on the site and the legal pages
  // Text variables (Cloudflare → Settings → Variables). Public: they reach the browser.
  TURNSTILE_SITE_KEY?: string; // Text variable: public key of the Turnstile widget
  TURNSTILE_SECRET?: string;   // Secret: server key of the Turnstile widget
  TURNSTILE_OPTIONAL?: string; // "1" only in local development and tests: run without Turnstile (production refuses instead)
  CREEM_PRODUCT_5?: string;  // Text: Creem product id of the big word ($5)
  CREEM_PRODUCT_10?: string; // Text: Creem product id of the gold word ($10)
  // Secrets (Cloudflare → Settings → Variables → type Secret).
  CREEM_API_KEY?: string;        // Secret: opens checkouts and checks them hourly (creem_test_… = test mode)
  CREEM_WEBHOOK_SECRET?: string; // Secret: signs Creem webhooks
  ADMIN_TOKEN?: string;
  ADMIN_PAGE_PASSWORD?: string; // Secret: the /admin password (used instead of ADMIN_TOKEN when set)
  IP_SALT?: string;
  RL_WRITE?: RateLimit;   // per-address limit on writes (free word, gift, orders, admin login)
  RL_LOOKUP?: RateLimit;  // per-address limit on lookups (gift-link checks, search)
  LIVE_PUSH?: string;   // Text, 'on' to push new versions to open pages over the online WebSocket (default off)
  FEED_TTL_MS?: string; // tests only: how stale an instance's copy of the sentence may be (default 2000)
}
